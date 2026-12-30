/**
 * Student authentication + session/CSRF/origin enforcement, exercised over the real HTTP pipeline
 * against PostgreSQL and Redis with mock SMS/mail providers (the mock records what would be sent).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import { ApiErrorCode } from "@raderah/shared";
import request from "supertest";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { createTestApp, resetDb } from "../../test/app.helper.js";
import { AuditService } from "../audit/index.js";
import { sha256 } from "../common/crypto.js";
import { MailService } from "../mail/index.js";
import { type MockMailProvider } from "../mail/mail.service.js";
import { PrismaService } from "../prisma/index.js";
import { RateLimitService } from "../ratelimit/index.js";
import { type MockSmsProvider, SmsService } from "../sms/index.js";
import { PLACEHOLDER_NAME } from "../users/index.js";

const ORIGIN = "http://localhost:3000";
const PHONE_INPUT = "۰۹۱۲ ۱۲۳ ۴۵۶۷"; // Persian digits + separators, exactly what a user types
const PHONE_E164 = "+989121234567";
const PHONE_LOCAL = "09121234567";

type Jar = Record<string, string>;
const cookiesOf = (res: request.Response): Jar =>
  Object.fromEntries(
    ((res.headers["set-cookie"] as unknown as string[] | undefined) ?? []).map((c: string) => {
      const pair = c.split(";")[0]!;
      const i = pair.indexOf("=");
      return [pair.slice(0, i), pair.slice(i + 1)];
    }),
  );
const cookieHeader = (jar: Jar) =>
  Object.entries(jar)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");

let app: NestExpressApplication;
let api: ReturnType<typeof request>;
let prisma: PrismaService;
let rl: RateLimitService;
let sms: MockSmsProvider;
let mail: MockMailProvider;

beforeAll(async () => {
  app = await createTestApp();
  prisma = app.get(PrismaService);
  rl = app.get(RateLimitService);
  sms = app.get(SmsService).provider as MockSmsProvider;
  mail = app.get(MailService).provider as MockMailProvider;
  api = request(app.getHttpServer());
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetDb(prisma);
  await rl.clear();
  sms.sent.length = 0;
  mail.sent.length = 0;
  sms.failNext = false;
});

const otpRequest = (phone = PHONE_INPUT) =>
  api.post("/api/v1/auth/otp/request").set("Origin", ORIGIN).send({ phone });

/** Requests a code and returns it (read from the mock provider — the API never exposes it). */
async function requestCode(phone = PHONE_INPUT, phoneLocal = PHONE_LOCAL): Promise<string> {
  const res = await otpRequest(phone);
  expect(res.status).toBe(200);
  const sent = sms.sent.filter((s) => s.kind === "otp").at(-1);
  expect(sent?.phone).toBe(phoneLocal);
  return sent!.text;
}

/** Full student sign-in → cookie jar + csrf token. */
async function signInStudent(
  phone = PHONE_INPUT,
  phoneLocal = PHONE_LOCAL,
): Promise<{ jar: Jar; csrf: string; res: request.Response }> {
  const code = await requestCode(phone, phoneLocal);
  const res = await api.post("/api/v1/auth/otp/verify").set("Origin", ORIGIN).send({ phone, code });
  expect(res.status).toBe(200);
  const jar = cookiesOf(res);
  return { jar, csrf: jar["raderah_csrf"]!, res };
}

const withSession = (req: request.Test, jar: Jar) =>
  req.set("Cookie", cookieHeader(jar)).set("Origin", ORIGIN).set("x-csrf-token", jar["raderah_csrf"]!);

/** Marks the current code of `phone` as used so the resend cooldown no longer applies. */
const consumeRows = async (phoneLocal = PHONE_LOCAL) => {
  const row = await prisma.otpRequest.findFirst({ orderBy: { createdAt: "desc" } });
  if (row) await prisma.otpRequest.update({ where: { id: row.id }, data: { consumedAt: new Date() } });
  void phoneLocal;
};

describe("student phone OTP", () => {
  it("normalizes Persian/Arabic digits, stores only an HMAC and sends a secure 6-digit code", async () => {
    const res = await otpRequest();
    expect(res.body).toEqual({ data: { sent: true, resendAfterSeconds: 90, expiresInSeconds: 120 } });
    const sent = sms.sent[0]!;
    expect(sent.phone).toBe(PHONE_LOCAL);
    expect(sent.text).toMatch(/^\d{6}$/);

    const row = await prisma.otpRequest.findFirstOrThrow();
    expect(row.phone).not.toContain(PHONE_E164);
    expect(row.codeHmac).toMatch(/^[0-9a-f]{64}$/);
    expect(row.codeHmac).not.toContain(sent.text);
    expect(row.codeHmac).not.toBe(sent.text);
    expect(res.body.data).not.toHaveProperty("code");
    expect(JSON.stringify(res.body)).not.toContain(sent.text);
    // Persian → English digit conversion also accepts the full-width forms typed on iOS
    const arabic = await api
      .post("/api/v1/auth/otp/request")
      .set("Origin", ORIGIN)
      .send({ phone: "٠٩۱۲۱۲۳۴۵۶۸" });
    expect(arabic.status).toBe(200);
    expect(sms.sent[1]!.phone).toBe("09121234568");
  });

  it("rejects invalid phone numbers with field details (and reveals nothing)", async () => {
    const res = await api.post("/api/v1/auth/otp/request").set("Origin", ORIGIN).send({ phone: "12345" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ApiErrorCode.VALIDATION_FAILED);
    expect(res.body.error.details.phone).toMatch(/معتبر/);
    expect(sms.sent).toHaveLength(0);
  });

  it("enforces the resend cooldown", async () => {
    await otpRequest();
    const res = await otpRequest();
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe(ApiErrorCode.RATE_LIMITED);
    expect(res.body.error.details.retryAfterSeconds).toBeGreaterThan(0);
    expect(res.body.error.details.retryAfterSeconds).toBeLessThanOrEqual(90);
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
    expect(sms.sent).toHaveLength(1);
  });

  it("verifies the code, creates the student and sets HttpOnly session + readable CSRF cookies", async () => {
    const code = await requestCode();
    const res = await api
      .post("/api/v1/auth/otp/verify")
      .set("Origin", ORIGIN)
      .send({ phone: PHONE_INPUT, code: toFa(code) });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      needsProfile: true,
      user: {
        role: "STUDENT",
        status: "ACTIVE",
        phone: PHONE_LOCAL,
        email: null,
        mfaEnabled: false,
        sessionKind: "STUDENT",
        fullName: PLACEHOLDER_NAME,
      },
    });

    const raw = ((res.headers["set-cookie"] as unknown as string[] | undefined) ?? []).map(String);
    const session = raw.find((c) => c.startsWith("raderah_session="))!;
    expect(session).toMatch(/; Path=\/; /);
    expect(session).toMatch(/HttpOnly/);
    expect(session).toMatch(/SameSite=Lax/i);
    expect(session).not.toMatch(/Secure/); // only on HTTPS (production)
    const csrf = raw.find((c) => c.startsWith("raderah_csrf="))!;
    expect(csrf).not.toMatch(/HttpOnly/);

    const jar = cookiesOf(res);
    const db = await prisma.session.findFirstOrThrow();
    expect(db.tokenHash).toBe(sha256(jar["raderah_session"]!));
    expect(db.tokenHash).not.toBe(jar["raderah_session"]);
    expect(db.csrfHash).toBe(sha256(jar["raderah_csrf"]!));
    expect(db.kind).toBe("STUDENT");
    const user = await prisma.user.findFirstOrThrow();
    expect(user.phone).not.toBe(PHONE_E164);
    expect(user.fullName).toBe(PLACEHOLDER_NAME);
    await app.get(AuditService).flush();
    expect(await prisma.auditLog.count({ where: { action: "auth.student.login" } })).toBe(1);
  });

  it("rejects a wrong code and counts the attempt", async () => {
    const code = await requestCode();
    const wrong = code === "000000" ? "000001" : "000000";
    const res = await api
      .post("/api/v1/auth/otp/verify")
      .set("Origin", ORIGIN)
      .send({ phone: PHONE_INPUT, code: wrong });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ApiErrorCode.VALIDATION_FAILED);
    expect((await prisma.otpRequest.findFirstOrThrow()).attempts).toBe(1);
  });

  it("a code is single-use", async () => {
    const code = await requestCode();
    const ok = await api
      .post("/api/v1/auth/otp/verify")
      .set("Origin", ORIGIN)
      .send({ phone: PHONE_INPUT, code });
    expect(ok.status).toBe(200);
    const again = await api
      .post("/api/v1/auth/otp/verify")
      .set("Origin", ORIGIN)
      .send({ phone: PHONE_INPUT, code });
    expect(again.status).toBe(400);
    expect(await prisma.user.count()).toBe(1);
  });

  it("an expired code is rejected", async () => {
    const code = await requestCode();
    await prisma.otpRequest.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await api
      .post("/api/v1/auth/otp/verify")
      .set("Origin", ORIGIN)
      .send({ phone: PHONE_INPUT, code });
    expect(res.status).toBe(400);
    expect(await prisma.user.count()).toBe(0);
  });

  it("a code dies after too many wrong attempts", async () => {
    const code = await requestCode();
    for (let i = 0; i < 10; i++) {
      expect(
        (
          await api
            .post("/api/v1/auth/otp/verify")
            .set("Origin", ORIGIN)
            .send({ phone: PHONE_INPUT, code: "000000" })
        ).status,
      ).toBe(400);
    }
    expect((await prisma.otpRequest.findFirstOrThrow()).attempts).toBe(10);
    const last = await api
      .post("/api/v1/auth/otp/verify")
      .set("Origin", ORIGIN)
      .send({ phone: PHONE_INPUT, code });
    expect(last.status).not.toBe(200);
    expect(await prisma.user.count()).toBe(0);
  });

  it("random codes for a number with no pending code do not burn that number's verify quota (strangers cannot lock a learner out)", async () => {
    const bogus = () =>
      api
        .post("/api/v1/auth/otp/verify")
        .set("Origin", ORIGIN)
        .send({ phone: PHONE_INPUT, code: "000000" });
    for (let i = 0; i < 15; i++) expect((await bogus()).status).toBe(400);
    expect(await prisma.otpRequest.count()).toBe(0);
    expect(await prisma.user.count()).toBe(0);
    // the real learner's code still works: the per-phone quota was not consumed by the noise
    const code = await requestCode();
    const ok = await api.post("/api/v1/auth/otp/verify").set("Origin", ORIGIN).send({ phone: PHONE_INPUT, code });
    expect(ok.status).toBe(200);
  });

  it("enforces the per-phone hourly quota", async () => {
    for (let i = 0; i < 5; i++) {
      expect((await otpRequest()).status).toBe(200);
      await consumeRows();
    }
    const sixth = await otpRequest();
    expect(sixth.status).toBe(429);
    expect(sixth.body.error.code).toBe(ApiErrorCode.RATE_LIMITED);
    expect(sms.sent).toHaveLength(5);
  });

  it("does not deliver when the provider fails: reported honestly, never as sent", async () => {
    sms.failNext = true;
    const res = await otpRequest();
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe(ApiErrorCode.SERVICE_UNAVAILABLE);
    expect(res.body.data).toBeUndefined();
    expect(await prisma.otpRequest.count({ where: { consumedAt: null } })).toBe(0);
  });

  it("signs an existing student back into the same account (no duplicates, any accepted form)", async () => {
    await signInStudent();
    await consumeRows(); // previous code consumed → resend cooldown no longer applies
    const code = await requestCode("+98 912 123 4567");
    const res = await api
      .post("/api/v1/auth/otp/verify")
      .set("Origin", ORIGIN)
      .send({ phone: "989121234567", code });
    expect(res.status).toBe(200);
    expect(await prisma.user.count()).toBe(1);
    expect(res.body.data.needsProfile).toBe(true);
  });
});

describe("sessions, CSRF and origin", () => {
  it("requires a session (secure by default)", async () => {
    const res = await api.get("/api/v1/auth/me");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe(ApiErrorCode.UNAUTHENTICATED);
    expect(res.body.error.requestId).toMatch(/^[\w-]{8,64}$/);
    expect(res.headers["x-request-id"]).toBe(res.body.error.requestId);
  });

  it("returns the current user for a valid session", async () => {
    const { jar } = await signInStudent();
    const res = await api.get("/api/v1/auth/me").set("Cookie", cookieHeader(jar));
    expect(res.status).toBe(200);
    expect(res.body.data.user.phone).toBe(PHONE_LOCAL);
    expect(res.body.data.user.id).toMatch(/^[\w-]+$/);
  });

  it("state-changing requests require the CSRF token bound to the session", async () => {
    const { jar, csrf } = await signInStudent();
    const noHeader = await api
      .patch("/api/v1/auth/profile")
      .set("Cookie", cookieHeader(jar))
      .set("Origin", ORIGIN)
      .send({ fullName: "Sara Ahmadi" });
    expect(noHeader.status).toBe(403);
    expect(noHeader.body.error.code).toBe(ApiErrorCode.CSRF_INVALID);
    const wrong = await api
      .patch("/api/v1/auth/profile")
      .set("Cookie", cookieHeader(jar))
      .set("Origin", ORIGIN)
      .set("x-csrf-token", "forged")
      .send({ fullName: "Sara Ahmadi" });
    expect(wrong.status).toBe(403);
    const ok = await api
      .patch("/api/v1/auth/profile")
      .set("Cookie", cookieHeader(jar))
      .set("Origin", ORIGIN)
      .set("x-csrf-token", csrf)
      .send({ fullName: "Sara Ahmadi" });
    expect(ok.status).toBe(200);
    expect(ok.body.data.user.fullName).toBe("Sara Ahmadi");
  });

  it("rejects state-changing requests without or with a foreign Origin (login CSRF)", async () => {
    const { jar, csrf } = await signInStudent();
    const noOrigin = await api
      .patch("/api/v1/auth/profile")
      .set("Cookie", cookieHeader(jar))
      .set("x-csrf-token", csrf)
      .send({ fullName: "X" });
    expect(noOrigin.status).toBe(403);
    expect(noOrigin.body.error.code).toBe(ApiErrorCode.CSRF_INVALID);
    const foreign = await api
      .patch("/api/v1/auth/profile")
      .set("Cookie", cookieHeader(jar))
      .set("Origin", "https://evil.example")
      .set("x-csrf-token", csrf)
      .send({ fullName: "X" });
    expect(foreign.status).toBe(403);
    // public endpoints are protected too
    const before = sms.sent.length;
    const loginForeign = await api
      .post("/api/v1/auth/otp/request")
      .set("Origin", "https://evil.example")
      .send({ phone: "09121112233" });
    expect(loginForeign.status).toBe(403);
    expect(sms.sent).toHaveLength(before);
  });

  it("profile completion + e-mail update (uniqueness enforced on sealed columns)", async () => {
    const { jar, csrf } = await signInStudent();
    const done = await withSession(api.post("/api/v1/auth/profile/complete"), {
      ...jar,
      raderah_csrf: csrf,
    }).send({ fullName: "Sara Ahmadi" });
    expect(done.status).toBe(200);
    expect(done.body.data.needsProfile).toBe(false);
    const email = await withSession(api.patch("/api/v1/auth/profile"), jar).send({
      email: "Sara@Example.com",
    });
    expect(email.status).toBe(200);
    expect(email.body.data.user.email).toBe("sara@example.com");
    const db = await prisma.user.findFirstOrThrow();
    expect(db.email).not.toContain("sara@example.com");
    expect(db.email).toMatch(/^v1\./);
  });

  it("logout revokes the session", async () => {
    const { jar } = await signInStudent();
    const out = await withSession(api.post("/api/v1/auth/logout"), jar).send({});
    expect(out.status).toBe(200);
    const me = await api.get("/api/v1/auth/me").set("Cookie", cookieHeader(jar));
    expect(me.status).toBe(401);
    const db = await prisma.session.findFirstOrThrow();
    expect(db.revokedAt).not.toBeNull();
    expect(db.revokeReason).toBe("logout");
  });

  it("lists sessions and revokes another device", async () => {
    const first = await signInStudent();
    const code = await requestCode();
    const second = cookiesOf(
      await api.post("/api/v1/auth/otp/verify").set("Origin", ORIGIN).send({ phone: PHONE_INPUT, code }),
    );
    const list = await api.get("/api/v1/auth/sessions").set("Cookie", cookieHeader(first.jar));
    expect(list.status).toBe(200);
    expect(list.body.data.items).toHaveLength(2);
    expect(list.body.data.items.filter((s: { isCurrent: boolean }) => s.isCurrent)).toHaveLength(1);
    expect(list.body.data.items[0].device).toBeTruthy();

    const other = list.body.data.items.find((s: { isCurrent: boolean }) => !s.isCurrent);
    const revoked = await withSession(api.delete(`/api/v1/auth/sessions/${other.id}`), first.jar).send();
    expect(revoked.status).toBe(200);
    const secondMe = await api.get("/api/v1/auth/me").set("Cookie", cookieHeader(second));
    expect(secondMe.status).toBe(401);
    const own = await withSession(
      api.delete(
        `/api/v1/auth/sessions/${list.body.data.items.find((s: { isCurrent: boolean }) => s.isCurrent).id}`,
      ),
      first.jar,
    ).send();
    expect(own.status).toBe(400);
  });

  it("suspended accounts lose access immediately", async () => {
    const { jar } = await signInStudent();
    await prisma.user.updateMany({ data: { status: "SUSPENDED" } });
    const blocked = await api.get("/api/v1/auth/me").set("Cookie", cookieHeader(jar));
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe(ApiErrorCode.FORBIDDEN);
    const again = await api.get("/api/v1/auth/me").set("Cookie", cookieHeader(jar));
    expect(again.status).toBe(401);
    expect((await prisma.session.findFirstOrThrow()).revokeReason).toBe("suspended");
  });

  it("expired sessions are rejected", async () => {
    const { jar } = await signInStudent();
    await prisma.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await api.get("/api/v1/auth/me").set("Cookie", cookieHeader(jar))).status).toBe(401);
  });

  it("health stays public and ready reports dependencies", async () => {
    const live = await api.get("/api/v1/health");
    expect(live.status).toBe(200);
    const ready = await api.get("/api/v1/health/ready");
    expect(ready.status).toBe(200);
    expect(ready.body.data.checks[0].name).toBe("database");
  });
});

/** Persian digits for the input form (what the browser sends). */
const toFa = (s: string) => s.replace(/[0-9]/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
