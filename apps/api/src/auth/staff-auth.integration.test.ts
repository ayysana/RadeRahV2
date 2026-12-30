/**
 * Staff authentication (password + mandatory TOTP, recovery codes, lockout, invitations) and the
 * role/permission model — real HTTP pipeline, PostgreSQL + Redis, mock SMS/mail providers.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import { ApiErrorCode, type Role } from "@raderah/shared";
import request from "supertest";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { createTestApp, resetDb } from "../../test/app.helper.js";
import { AuditService } from "../audit/index.js";
import { FieldCipher, MfaCipher, currentStep, randomBase64Key, totpAt } from "../crypto/index.js";
import { MailService, type MockMailProvider } from "../mail/index.js";
import { PrismaService } from "../prisma/index.js";
import { RateLimitService } from "../ratelimit/index.js";
import { type MockSmsProvider, SmsService } from "../sms/index.js";
import { sha256 } from "../common/crypto.js";
import { hashPassword } from "./password.js";
import { normalizeRecoveryCode } from "./mfa.service.js";

const ORIGIN = "http://localhost:3000";
const PASSWORD = "Correct-Horse-9";

type Jar = Record<string, string>;
const cookiesOf = (res: request.Response): Jar =>
  Object.fromEntries(
    ((res.headers["set-cookie"] as unknown as string[] | undefined) ?? []).map((c) => {
      const pair = c.split(";")[0]!;
      const i = pair.indexOf("=");
      return [pair.slice(0, i), pair.slice(i + 1)];
    }),
  );
const cookieHeader = (jar: Jar) =>
  Object.entries(jar)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
const withSession = (req: request.Test, jar: Jar) =>
  req.set("Cookie", cookieHeader(jar)).set("Origin", ORIGIN).set("x-csrf-token", jar["raderah_csrf"]!);

let app: NestExpressApplication;
let api: ReturnType<typeof request>;
let prisma: PrismaService;
let rl: RateLimitService;
let mail: MockMailProvider;
let sms: MockSmsProvider;
let fieldCipher: FieldCipher;
let mfaCipher: MfaCipher;

beforeAll(async () => {
  app = await createTestApp();
  prisma = app.get(PrismaService);
  rl = app.get(RateLimitService);
  mail = app.get(MailService).provider as MockMailProvider;
  sms = app.get(SmsService).provider as MockSmsProvider;
  fieldCipher = app.get(FieldCipher);
  mfaCipher = app.get(MfaCipher);
  api = request(app.getHttpServer());
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetDb(prisma);
  await rl.clear();
  mail.sent.length = 0;
  mail.failNext = false;
  sms.sent.length = 0;
});

const post = (path: string) => api.post(`/api/v1${path}`).set("Origin", ORIGIN);
const flushAudit = () => app.get(AuditService).flush();

/** Inserts an invitation row the way `StaffInvitationService.create` does and returns the raw token. */
async function insertInvitation(email: string, role: Role) {
  const token = `tok-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
  await prisma.staffInvitation.create({
    data: {
      email: fieldCipher.encrypt(email),
      fullName: "Invited Person",
      role,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  return token;
}

/** Full invitation → enrollment flow through the API. */
async function acceptAndEnroll(email: string, role: Role, password = PASSWORD) {
  const token = await insertInvitation(email, role);
  const accepted = await post("/staff/auth/accept-invitation").send({
    token,
    password,
    fullName: "Staff One",
  });
  expect(accepted.status).toBe(200);
  expect(accepted.body.data).toMatchObject({ enrollmentRequired: true, email });
  const enroll = await post("/staff/auth/enroll").send({ ticket: accepted.body.data.ticket });
  expect(enroll.status).toBe(200);
  const { secret, otpauthUri } = enroll.body.data;
  expect(secret).toMatch(/^[A-Z2-7]{32}$/);
  expect(otpauthUri).toContain(`secret=${secret}`);
  const confirmed = await post("/staff/auth/enroll/confirm").send({
    ticket: accepted.body.data.ticket,
    code: totpAt(secret, currentStep()),
  });
  expect(confirmed.status).toBe(200);
  const jar = cookiesOf(confirmed);
  return {
    jar,
    csrf: jar["raderah_csrf"]!,
    secret,
    recoveryCodes: confirmed.body.data.recoveryCodes as string[],
    userId: confirmed.body.data.user.id as string,
  };
}

/** Staff user created directly in the database (already enrolled). */
async function seedStaff(email: string, role: Role, password = PASSWORD, options: { mfa?: boolean } = {}) {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  const user = await prisma.user.create({
    data: {
      email: fieldCipher.encrypt(email.toLowerCase()),
      fullName: "Seeded Staff",
      role,
      passwordHash: await hashPassword(password),
      ...(options.mfa === false ? {} : { mfaEnabled: true, mfaSecretEnc: mfaCipher.seal(secret) }),
    },
  });
  return { user, secret };
}

async function passwordOk(email: string, password = PASSWORD) {
  const res = await post("/staff/auth/login").send({ email, password });
  expect(res.status).toBe(200);
  expect(res.body.data.mfaRequired).toBe(true);
  return res.body.data.ticket as string;
}

const mfa = (ticket: string, code: string) => post("/staff/auth/mfa").send({ ticket, code });

/** The code the mock SMS provider just received for `phoneLocal` (the API itself never exposes it). */
const lastCode = (phoneLocal: string) =>
  sms.sent.filter((s) => s.kind === "otp" && s.phone === phoneLocal).at(-1)!.text;

/** Student sign-in through the API → cookie jar. */
async function signInStudent(phoneLocal: string) {
  expect((await post("/auth/otp/request").send({ phone: phoneLocal })).status).toBe(200);
  const res = await post("/auth/otp/verify").send({ phone: phoneLocal, code: lastCode(phoneLocal) });
  expect(res.status).toBe(200);
  return cookiesOf(res);
}

const userByEmail = (email: string) =>
  prisma.user.findFirstOrThrow({ where: { email: fieldCipher.encrypt(email.toLowerCase()) } });

describe("staff invitation + enrollment", () => {
  it("accept → enroll → confirm issues a staff session and recovery codes (invitation is single-use)", async () => {
    const token = await insertInvitation("new@example.com", "ADMIN");
    const accepted = await post("/staff/auth/accept-invitation").send({
      token,
      password: PASSWORD,
      fullName: "New Admin",
    });
    expect(accepted.status).toBe(200);
    const reused = await post("/staff/auth/accept-invitation").send({ token, password: PASSWORD });
    expect(reused.status).toBe(410);
    expect(reused.body.error.code).toBe(ApiErrorCode.GONE);

    const ticket = accepted.body.data.ticket as string;
    const enroll = await post("/staff/auth/enroll").send({ ticket });
    expect(enroll.status).toBe(200);
    const { secret, otpauthUri, email } = enroll.body.data;
    expect(email).toBe("new@example.com");
    expect(otpauthUri).toMatch(/^otpauth:\/\/totp\/RadeRah:new%40example\.com\?/);
    expect(decodeURIComponent(otpauthUri)).toContain(`secret=${secret}`);

    const current = totpAt(secret, currentStep());
    const wrong = await post("/staff/auth/enroll/confirm").send({
      ticket,
      code: current === "000000" ? "000001" : "000000",
    });
    expect(wrong.status).toBe(400);
    const confirmed = await post("/staff/auth/enroll/confirm").send({ ticket, code: current });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.data.user).toMatchObject({
      role: "ADMIN",
      fullName: "New Admin",
      email: "new@example.com",
      mfaEnabled: true,
    });
    expect(confirmed.body.data.recoveryCodes).toHaveLength(10);

    const me = await api.get("/api/v1/staff/auth/me").set("Cookie", cookieHeader(cookiesOf(confirmed)));
    expect(me.status).toBe(200);

    const db = await prisma.user.findFirstOrThrow();
    expect(db.passwordHash).toMatch(/^\$argon2id\$/);
    expect(db.mfaEnabled).toBe(true);
    expect(db.mfaSecretEnc).not.toContain(secret);
    expect(db.mfaPendingSecretEnc).toBeNull();
    const codes = await prisma.mfaRecoveryCode.findMany();
    expect(codes).toHaveLength(10);
    for (const code of codes) expect(code.codeHash).toMatch(/^[0-9a-f]{64}$/);
    // keyed hashes: a database leak alone cannot be brute-forced into a usable second factor
    for (const displayed of confirmed.body.data.recoveryCodes as string[])
      expect(codes.map((c) => c.codeHash)).not.toContain(sha256(normalizeRecoveryCode(displayed)));
    expect(JSON.stringify(codes)).not.toContain(confirmed.body.data.recoveryCodes[0]);
    await flushAudit();
    expect(
      await prisma.auditLog.count({
        where: { action: { in: ["staff.invitation_accepted", "user.mfa_enrolled", "auth.staff.login"] } },
      }),
    ).toBe(3);
  });

  it("rejects weak passwords, reused tokens and expired invitations", async () => {
    const token = await insertInvitation("x@example.com", "EDITOR");
    const short = await post("/staff/auth/accept-invitation").send({ token, password: "Ab1" });
    expect(short.status).toBe(400);
    expect(short.body.error.details.password).toBeTruthy();
    const lettersOnly = await post("/staff/auth/accept-invitation").send({ token, password: "abcdefghijk" });
    expect(lettersOnly.status).toBe(400);
    const accepted = await post("/staff/auth/accept-invitation").send({ token, password: PASSWORD });
    expect(accepted.status).toBe(200);
    expect((await post("/staff/auth/accept-invitation").send({ token, password: PASSWORD })).status).toBe(
      410,
    );

    const expired = await insertInvitation("y@example.com", "EDITOR");
    await prisma.staffInvitation.update({
      where: { tokenHash: sha256(expired) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(
      (await post("/staff/auth/accept-invitation").send({ token: expired, password: PASSWORD })).status,
    ).toBe(410);
    expect(await prisma.user.count()).toBe(1);
  });

  it("an enrollment ticket dies after too many wrong codes and never opens a session", async () => {
    const token = await insertInvitation("z@example.com", "EDITOR");
    const { ticket } = (await post("/staff/auth/accept-invitation").send({ token, password: PASSWORD })).body
      .data;
    for (let i = 0; i < 5; i++) await post("/staff/auth/enroll/confirm").send({ ticket, code: "111111" });
    expect((await post("/staff/auth/enroll/confirm").send({ ticket, code: "111111" })).status).toBe(410);
    expect((await prisma.user.findFirstOrThrow()).mfaEnabled).toBe(false);
    expect(await prisma.session.count()).toBe(0);
  });
});

describe("staff sign-in", () => {
  it("needs password AND TOTP; tickets and TOTP codes are single-use (replay rejected)", async () => {
    const { secret } = await seedStaff("login@example.com", "ADMIN");
    const wrong = await post("/staff/auth/login").send({ email: "login@example.com", password: "nope" });
    expect(wrong.status).toBe(401);
    const unknown = await post("/staff/auth/login").send({ email: "ghost@example.com", password: "nope" });
    expect(unknown.status).toBe(401);
    expect(unknown.body.error).toMatchObject({
      code: wrong.body.error.code,
      message: wrong.body.error.message,
    }); // no account enumeration

    const ticket = await passwordOk("login@example.com");
    const current = totpAt(secret, currentStep());
    expect((await mfa(ticket, current === "000000" ? "000001" : "000000")).status).toBe(400);
    const ok = await mfa(ticket, current);
    expect(ok.status).toBe(200);
    expect(ok.body.data.user.role).toBe("ADMIN");
    expect((await mfa(ticket, current)).status).toBe(410); // ticket consumed

    const ticket2 = await passwordOk("login@example.com");
    expect((await mfa(ticket2, current)).status).toBe(400); // same TOTP code = replay
    const next = await mfa(ticket2, totpAt(secret, currentStep() + 1));
    expect(next.status).toBe(200);
    expect((await prisma.user.findFirstOrThrow()).mfaLastCounter).toBe(currentStep() + 1);
    expect(await prisma.session.count({ where: { kind: "STAFF" } })).toBe(2);
  });

  it("a staff account without MFA is offered enrollment — never a session", async () => {
    await seedStaff("legacy@example.com", "ADMIN", PASSWORD, { mfa: false });
    const res = await post("/staff/auth/login").send({ email: "legacy@example.com", password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.data.enrollmentRequired).toBe(true);
    expect(res.body.data.mfaRequired).toBeUndefined();
    expect(await prisma.session.count()).toBe(0);
  });

  it("recovery codes sign in once and report how many remain", async () => {
    const { recoveryCodes } = await acceptAndEnroll("rec@example.com", "ADMIN");
    expect(
      (
        await post("/staff/auth/recovery").send({
          ticket: await passwordOk("rec@example.com"),
          code: "AAAAA-AAAAA",
        })
      ).status,
    ).toBe(400);
    const used = await post("/staff/auth/recovery").send({
      ticket: await passwordOk("rec@example.com"),
      code: recoveryCodes[0]!.toLowerCase(),
    });
    expect(used.status).toBe(200);
    expect(used.body.data.recoveryCodesLeft).toBe(9);
    const again = await post("/staff/auth/recovery").send({
      ticket: await passwordOk("rec@example.com"),
      code: recoveryCodes[0]!,
    });
    expect(again.status).toBe(400);
  });

  it("locks the account after repeated failures without revealing anything to a stranger (423 only with the right password)", async () => {
    const { user } = await seedStaff("lock@example.com", "ADMIN");
    const attempt = (password: string) => post("/staff/auth/login").send({ email: "lock@example.com", password });
    const unknown = await post("/staff/auth/login").send({ email: "nobody@example.com", password: "wrong" });
    for (let i = 0; i < 4; i++) expect((await attempt("wrong")).status).toBe(401);
    // the fifth failure locks the account — but the answer is the same generic 401 as for an unknown account
    const locked = await attempt("wrong");
    expect(locked.status).toBe(401);
    const { requestId: _r1, ...generic } = unknown.body.error;
    const { requestId: _r2, ...got } = locked.body.error;
    void _r1;
    void _r2;
    // identical wording and code for a locked account and an unknown one (requestId aside)
    expect(got).toEqual(generic);
    expect(got).toEqual({ code: ApiErrorCode.UNAUTHENTICATED, message: "ایمیل یا رمز عبور نادرست است." });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).lockedUntil).toBeInstanceOf(Date);
    // more wrong passwords during the lock: still the generic 401, the lock stays
    expect((await attempt("wrong")).status).toBe(401);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).lockedUntil).toBeInstanceOf(Date);
    // the right password does not bypass an active lock — now the lock is this person's business
    const right = await attempt(PASSWORD);
    expect(right.status).toBe(423);
    expect(right.body.error.code).toBe(ApiErrorCode.ACCOUNT_LOCKED);
    expect(right.body.error.details.retryAfterSeconds).toBeGreaterThan(60);
    expect(Number(right.headers["retry-after"])).toBeGreaterThan(60);
    await prisma.user.update({ where: { id: user.id }, data: { lockedUntil: new Date(Date.now() - 1000) } });
    expect(
      (await post("/staff/auth/login").send({ email: "lock@example.com", password: PASSWORD })).status,
    ).toBe(200);
    const db = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(db.failedLoginCount).toBe(0);
    expect(db.lockedUntil).toBeNull();
  });

  it("a suspended account is not revealed by a wrong password either (403 only after the password is proven)", async () => {
    const { user } = await seedStaff("suspended@example.com", "ADMIN");
    await prisma.user.update({ where: { id: user.id }, data: { status: "SUSPENDED" } });
    const wrong = await post("/staff/auth/login").send({ email: "suspended@example.com", password: "wrong" });
    expect(wrong.status).toBe(401);
    const unknown = await post("/staff/auth/login").send({ email: "ghost@example.com", password: "wrong" });
    const strip = (e: Record<string, unknown>) => {
      const { requestId: _r, ...rest } = e;
      void _r;
      return rest;
    };
    expect(strip(wrong.body.error)).toEqual(strip(unknown.body.error));
    expect(strip(wrong.body.error)).toEqual({ code: ApiErrorCode.UNAUTHENTICATED, message: "ایمیل یا رمز عبور نادرست است." });
    const right = await post("/staff/auth/login").send({ email: "suspended@example.com", password: PASSWORD });
    expect(right.status).toBe(403);
  });

  it("password change needs the current password and revokes every other session", async () => {
    const { jar, secret } = await acceptAndEnroll("pw@example.com", "ADMIN", "Old-Pass-123");
    const jar2 = cookiesOf(
      await mfa(await passwordOk("pw@example.com", "Old-Pass-123"), totpAt(secret, currentStep() + 1)),
    );
    expect((await api.get("/api/v1/staff/auth/me").set("Cookie", cookieHeader(jar2))).status).toBe(200);

    expect(
      (
        await withSession(api.post("/api/v1/staff/auth/password"), jar).send({
          currentPassword: "nope",
          newPassword: "Brand-New-456",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await withSession(api.post("/api/v1/staff/auth/password"), jar).send({
          currentPassword: "Old-Pass-123",
          newPassword: "Old-Pass-123",
        })
      ).status,
    ).toBe(400);
    const changed = await withSession(api.post("/api/v1/staff/auth/password"), jar).send({
      currentPassword: "Old-Pass-123",
      newPassword: "Brand-New-456",
    });
    expect(changed.status).toBe(200);
    expect(changed.body.data.revokedSessions).toBe(1);
    expect((await api.get("/api/v1/staff/auth/me").set("Cookie", cookieHeader(jar2))).status).toBe(401);
    expect((await api.get("/api/v1/staff/auth/me").set("Cookie", cookieHeader(jar))).status).toBe(200);
    expect(
      (await post("/staff/auth/login").send({ email: "pw@example.com", password: "Old-Pass-123" })).status,
    ).toBe(401);
    expect(
      (await post("/staff/auth/login").send({ email: "pw@example.com", password: "Brand-New-456" })).status,
    ).toBe(200);
  });

  it("session kinds are enforced: a student cannot use staff routes and staff sessions need MFA", async () => {
    const student = await signInStudent("09120000001");
    const me = await api.get("/api/v1/staff/auth/me").set("Cookie", cookieHeader(student));
    expect(me.status).toBe(403);
    expect(me.body.error.code).toBe(ApiErrorCode.FORBIDDEN);

    // a STAFF session whose user lost MFA (inconsistent state) is revoked on first use
    const { user } = await seedStaff("mf@example.com", "ADMIN");
    const raw = "s".repeat(40);
    await prisma.session.create({
      data: {
        userId: user.id,
        kind: "STAFF",
        tokenHash: sha256(raw),
        csrfHash: sha256("c"),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: false } });
    const res = await api.get("/api/v1/staff/auth/me").set("Cookie", `raderah_session=${raw}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe(ApiErrorCode.MFA_ENROLLMENT_REQUIRED);
    expect((await prisma.session.findFirstOrThrow({ where: { kind: "STAFF" } })).revokeReason).toBe("mfa");
  });
});

describe("roles, permissions and administration", () => {
  it("students and editors cannot reach user administration; admins can (PII decrypted only here)", async () => {
    const { jar: admin } = await acceptAndEnroll("admin@example.com", "ADMIN");
    const { jar: editor } = await acceptAndEnroll("editor@example.com", "EDITOR");
    const student = await signInStudent("09120000001");
    expect((await api.get("/api/v1/users").set("Cookie", cookieHeader(student))).status).toBe(403);
    expect((await api.get("/api/v1/users").set("Cookie", cookieHeader(editor))).status).toBe(403);
    expect((await api.get("/api/v1/audit-logs").set("Cookie", cookieHeader(editor))).status).toBe(403);

    const list = await api.get("/api/v1/users?pageSize=50").set("Cookie", cookieHeader(admin));
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(3);
    expect(list.body.meta).toMatchObject({ page: 1, pageSize: 50, total: 3, totalPages: 1 });
    const byPhone = await api.get("/api/v1/users?q=09120000001").set("Cookie", cookieHeader(admin));
    expect(byPhone.body.data).toHaveLength(1);
    expect(byPhone.body.data[0].phone).toBe("09120000001");
    const byEmail = await api.get("/api/v1/users?q=editor@example.com").set("Cookie", cookieHeader(admin));
    expect(byEmail.body.data[0]).toMatchObject({
      email: "editor@example.com",
      role: "EDITOR",
      mfaEnabled: true,
    });
    expect(JSON.stringify(list.body)).not.toContain("v1.");

    // a row sealed with another key (key loss/rotation) must not break the whole list: no PII is
    // shown for that row and the request still succeeds
    const me = await api.get("/api/v1/auth/me").set("Cookie", cookieHeader(student));
    const studentId = me.body.data.user.id as string;
    const originalSeal = await prisma.user.findUniqueOrThrow({ where: { id: studentId }, select: { phone: true } });
    await prisma.user.update({ where: { id: studentId }, data: { phone: new FieldCipher(randomBase64Key()).encrypt("+989120000001") } });
    const degraded = await api.get("/api/v1/users?pageSize=50").set("Cookie", cookieHeader(admin));
    expect(degraded.status).toBe(200);
    expect(degraded.body.data.find((u: { id: string }) => u.id === studentId)).toMatchObject({ phone: null });
    expect(JSON.stringify(degraded.body)).not.toContain("v1.");
    await prisma.user.update({ where: { id: studentId }, data: { phone: originalSeal.phone } });
    expect((await api.get("/api/v1/users?q=09120000001").set("Cookie", cookieHeader(admin))).body.data).toHaveLength(1);
    expect((await api.get("/api/v1/users?page=0").set("Cookie", cookieHeader(admin))).status).toBe(400);
  });

  it("status/role changes honour the hierarchy and revoke sessions", async () => {
    const { jar: superJar } = await acceptAndEnroll("root@example.com", "SUPER_ADMIN");
    const { jar: admin, userId: adminId } = await acceptAndEnroll("admin2@example.com", "ADMIN");
    const studentJar = await signInStudent("09120000003");
    const studentId = (await prisma.user.findFirstOrThrow({ where: { role: "STUDENT" } })).id;
    const superId = (await prisma.user.findFirstOrThrow({ where: { role: "SUPER_ADMIN" } })).id;

    expect(
      (await withSession(api.patch(`/api/v1/users/${studentId}`), admin).send({ role: "SUPER_ADMIN" }))
        .status,
    ).toBe(403);
    expect(
      (await withSession(api.patch(`/api/v1/users/${superId}`), admin).send({ status: "SUSPENDED" })).status,
    ).toBe(403);
    expect(
      (await withSession(api.patch(`/api/v1/users/${adminId}`), admin).send({ status: "SUSPENDED" })).status,
    ).toBe(400);
    expect((await withSession(api.patch(`/api/v1/users/${studentId}`), admin).send({})).status).toBe(400);

    const suspend = await withSession(api.patch(`/api/v1/users/${studentId}`), admin).send({
      status: "SUSPENDED",
    });
    expect(suspend.status).toBe(200);
    expect(suspend.body.data.status).toBe("SUSPENDED");
    const meAfter = await api.get("/api/v1/auth/me").set("Cookie", cookieHeader(studentJar));
    expect([401, 403]).toContain(meAfter.status); // session revoked on suspension (401) or blocked (403)
    expect((await prisma.session.findFirstOrThrow({ where: { kind: "STUDENT" } })).revokeReason).toBe(
      "suspended",
    );
    // a suspended student cannot sign in either
    expect((await post("/auth/otp/request").send({ phone: "09120000003" })).status).toBe(200);
    expect(
      (await post("/auth/otp/verify").send({ phone: "09120000003", code: lastCode("09120000003") })).status,
    ).toBe(403);

    expect(
      (await withSession(api.patch(`/api/v1/users/${adminId}`), superJar).send({ role: "EDITOR" })).status,
    ).toBe(200);
    expect((await api.get("/api/v1/staff/auth/me").set("Cookie", cookieHeader(admin))).status).toBe(401); // role change revoked it
    await flushAudit();
    expect(
      await prisma.auditLog.count({
        where: { action: { in: ["user.status_changed", "user.role_changed"] } },
      }),
    ).toBe(2);
  });

  it("admin↔admin role changes are SUPER_ADMIN-only; demoting to STUDENT needs a phone; anonymize erases PII for good", async () => {
    const { jar: superJar } = await acceptAndEnroll("super3@example.com", "SUPER_ADMIN");
    const { jar: admin } = await acceptAndEnroll("adm3@example.com", "ADMIN");
    const { userId: peerId } = await acceptAndEnroll("peer2@example.com", "ADMIN");

    // an ADMIN must not demote (or otherwise change) a peer ADMIN — only a SUPER_ADMIN may
    expect(
      (await withSession(api.patch(`/api/v1/users/${peerId}`), admin).send({ role: "EDITOR" })).status,
    ).toBe(403);
    expect(
      (await withSession(api.patch(`/api/v1/users/${peerId}`), superJar).send({ role: "EDITOR" })).status,
    ).toBe(200);

    // demoting staff to STUDENT without a phone would brick the account (no OTP, no staff login)
    expect((await prisma.user.findUniqueOrThrow({ where: { id: peerId } })).role).toBe("EDITOR");
    expect(
      (await withSession(api.patch(`/api/v1/users/${peerId}`), superJar).send({ role: "STUDENT" })).status,
    ).toBe(400);

    // the data-removal path: anonymization erases the personal data in place and ends access
    await signInStudent("09120000005");
    const studentId = (await prisma.user.findFirstOrThrow({ where: { role: "STUDENT" } })).id;
    expect((await withSession(api.post(`/api/v1/users/${studentId}/anonymize`), admin).send()).status).toBe(200);
    const erased = await prisma.user.findUniqueOrThrow({ where: { id: studentId } });
    expect(erased.phone).toBeNull();
    expect(erased.email).toBeNull();
    expect(erased.fullName).toContain("کاربر حذف‌شده");
    expect(erased.passwordHash).toBeNull();
    expect(await prisma.session.count({ where: { userId: studentId, revokedAt: null } })).toBe(0);
    await flushAudit();
    expect(await prisma.auditLog.count({ where: { action: "user.anonymized", entityId: studentId } })).toBe(1);
    // financial rows stay (append-only anyway): the audit trail and any wallet history survive as history
    expect((await withSession(api.post(`/api/v1/users/${studentId}/anonymize`), admin).send()).status).toBe(200); // idempotent
  });

  it("MFA reset: clears TOTP + codes, revokes staff sessions, keeps at least one SUPER_ADMIN", async () => {
    const { jar: a, userId: aId } = await acceptAndEnroll("sa1@example.com", "SUPER_ADMIN");
    const { jar: b, userId: bId } = await acceptAndEnroll("sa2@example.com", "SUPER_ADMIN");
    const { jar: admin } = await acceptAndEnroll("adm@example.com", "ADMIN");
    expect((await withSession(api.post(`/api/v1/users/${aId}/mfa-reset`), a).send()).status).toBe(400); // not your own
    expect((await withSession(api.post(`/api/v1/users/${bId}/mfa-reset`), admin).send()).status).toBe(403); // SUPER_ADMIN is untouchable for admins
    const reset = await withSession(api.post(`/api/v1/users/${bId}/mfa-reset`), a).send();
    expect(reset.status).toBe(200);
    expect(reset.body.data.mfaEnabled).toBe(false);
    expect(await prisma.mfaRecoveryCode.count({ where: { userId: bId } })).toBe(0);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: bId } })).mfaSecretEnc).toBeNull();
    expect((await api.get("/api/v1/staff/auth/me").set("Cookie", cookieHeader(b))).status).toBe(401);
    expect(
      (await post("/staff/auth/login").send({ email: "sa2@example.com", password: PASSWORD })).body.data
        .enrollmentRequired,
    ).toBe(true);
    await signInStudent("09120000009");
    const studentId = (await prisma.user.findFirstOrThrow({ where: { role: "STUDENT" } })).id;
    expect((await withSession(api.post(`/api/v1/users/${studentId}/mfa-reset`), a).send()).status).toBe(400);

    // an ADMIN may reset only an EDITOR's second factor (never a peer's — that would bypass it)
    const { jar: peer } = await acceptAndEnroll("peer@example.com", "ADMIN");
    const peerId = (await prisma.user.findFirstOrThrow({ where: { email: fieldCipher.encrypt("peer@example.com") } })).id;
    const { userId: editorId } = await acceptAndEnroll("ed@example.com", "EDITOR");
    expect((await withSession(api.post(`/api/v1/users/${peerId}/mfa-reset`), admin).send()).status).toBe(403);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: peerId } })).mfaEnabled).toBe(true);
    expect((await withSession(api.post(`/api/v1/users/${editorId}/mfa-reset`), admin).send()).status).toBe(200);
    void peer;
  });

  it("invitations: role scope, one pending per address, mail link, revoke", async () => {
    const { jar: admin } = await acceptAndEnroll("inv@example.com", "ADMIN");
    expect(
      (
        await withSession(api.post("/api/v1/staff/invitations"), admin).send({
          email: "boss@example.com",
          role: "SUPER_ADMIN",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await withSession(api.post("/api/v1/staff/invitations"), admin).send({
          email: "inv@example.com",
          role: "EDITOR",
        })
      ).status,
    ).toBe(409);

    const created = await withSession(api.post("/api/v1/staff/invitations"), admin).send({
      email: "Writer@Example.com",
      fullName: "Writer",
      role: "EDITOR",
    });
    expect(created.status).toBe(200);
    expect(created.body.data).toMatchObject({
      email: "writer@example.com",
      role: "EDITOR",
      fullName: "Writer",
    });
    expect(created.body.data).not.toHaveProperty("token");
    expect(mail.sent).toHaveLength(1);
    const link = mail.sent[0]!.text.match(/https?:\/\/\S+/)?.[0];
    expect(link).toMatch(/^http:\/\/localhost:3000\/#\/staff\/accept\?token=/);
    expect(mail.sent[0]!.html).toContain("فعال‌سازی حساب");
    expect(mail.sent[0]!.html).not.toContain(PASSWORD);

    await withSession(api.post("/api/v1/staff/invitations"), admin).send({
      email: "writer@example.com",
      role: "EDITOR",
    });
    expect(await prisma.staffInvitation.count({ where: { usedAt: null } })).toBe(1); // older invitation invalidated
    const list = await api.get("/api/v1/staff/invitations").set("Cookie", cookieHeader(admin));
    expect(list.body.data).toHaveLength(1);
    expect(
      (await withSession(api.delete(`/api/v1/staff/invitations/${list.body.data[0].id}`), admin).send()).body
        .data.revoked,
    ).toBe(true);
    expect(
      (await api.get("/api/v1/staff/invitations").set("Cookie", cookieHeader(admin))).body.data,
    ).toHaveLength(0);
    const firstToken = mail.sent[0]!.text.match(/token=([\w%.-]+)/)![1]!;
    expect(
      (
        await post("/staff/auth/accept-invitation").send({
          token: decodeURIComponent(firstToken),
          password: PASSWORD,
        })
      ).status,
    ).toBe(410);
  });

  it("the mailed link works end-to-end and a failed mail never leaves a live invitation", async () => {
    const { jar: admin } = await acceptAndEnroll("mail@example.com", "ADMIN");
    await withSession(api.post("/api/v1/staff/invitations"), admin).send({
      email: "link@example.com",
      role: "EDITOR",
    });
    const match = mail.sent[0]!.text.match(/https?:\/\/\S+/);
    const link = match?.[0] ?? "";
    expect(link).toMatch(/\/staff\/accept\?token=/);
    // the web app is hash-routed: the query lives in the fragment
    const token = new URLSearchParams(new URL(link).hash.split("?")[1] ?? "").get("token") ?? "";
    const accepted = await post("/staff/auth/accept-invitation").send({ token, password: PASSWORD });
    expect(accepted.status).toBe(200);
    expect((await userByEmail("link@example.com")).role).toBe("EDITOR");

    mail.failNext = true;
    const failed = await withSession(api.post("/api/v1/staff/invitations"), admin).send({
      email: "nope@example.com",
      role: "EDITOR",
    });
    expect(failed.status).toBe(503);
    expect(await prisma.staffInvitation.count({ where: { usedAt: null } })).toBe(0);
  });

  it("audit trail records auth events and masks personal data", async () => {
    const { jar } = await acceptAndEnroll("audit@example.com", "ADMIN");
    await signInStudent("09120000077");
    await flushAudit();
    const logs = await api.get("/api/v1/audit-logs?pageSize=50").set("Cookie", cookieHeader(jar));
    expect(logs.status).toBe(200);
    const actions = logs.body.data.map((l: { action: string }) => l.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "user.created",
        "staff.invitation_accepted",
        "user.mfa_enrolled",
        "auth.staff.login",
        "auth.otp.requested",
        "auth.student.login",
      ]),
    );
    const otpLog = logs.body.data.find((l: { action: string }) => l.action === "auth.otp.requested");
    expect(otpLog.metadata.phone).toBe("0912***0077");
    expect(JSON.stringify(logs.body)).not.toContain("09120000077");
    expect(JSON.stringify(logs.body)).not.toContain("audit@example.com");
    expect(
      (await api.get("/api/v1/audit-logs?action=auth.otp.requested").set("Cookie", cookieHeader(jar))).body
        .meta.total,
    ).toBe(1);
  });
});
