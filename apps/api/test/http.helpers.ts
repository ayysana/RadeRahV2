/**
 * HTTP-level test helpers shared by integration suites: cookie jars, CSRF header, student/staff
 * sign-in through the real endpoints (OTP codes come from the mock SMS provider).
 */
import type request from "supertest";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Role } from "@raderah/shared";
import { PrismaService } from "../src/prisma/index.js";
import { FieldCipher, MfaCipher, currentStep, totpAt } from "../src/crypto/index.js";
import { hashPassword } from "../src/auth/password.js";
import { SmsService } from "../src/sms/index.js";
import type { MockSmsProvider } from "../src/sms/index.js";

export const ORIGIN = "http://localhost:3000";
export const STAFF_PASSWORD = "Correct-Horse-9";

export type Jar = Record<string, string>;

export const cookiesOf = (res: request.Response): Jar =>
  Object.fromEntries(
    ((res.headers["set-cookie"] as unknown as string[] | undefined) ?? []).map((c) => {
      const pair = c.split(";")[0]!;
      const i = pair.indexOf("=");
      return [pair.slice(0, i), pair.slice(i + 1)];
    }),
  );

export const cookieHeader = (jar: Jar) =>
  Object.entries(jar)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");

/** Request with session cookie + Origin + bound CSRF token (what the browser sends on writes). */
export const withSession = (req: request.Test, jar: Jar) =>
  req
    .set("Cookie", cookieHeader(jar))
    .set("Origin", ORIGIN)
    .set("x-csrf-token", jar["raderah_csrf"] ?? "");

export const anonymous = (req: request.Test) => req.set("Origin", ORIGIN);

/** Student sign-in through the OTP endpoints → cookie jar. */
export async function signInStudent(
  app: NestExpressApplication,
  api: ReturnType<typeof request>,
  phoneLocal: string,
): Promise<Jar> {
  expectStatus(await anonymous(api.post("/api/v1/auth/otp/request")).send({ phone: phoneLocal }), 200);
  const sms = app.get(SmsService).provider as MockSmsProvider;
  const code = sms.sent.filter((s) => s.kind === "otp" && s.phone === phoneLocal).at(-1)!.text;
  const res = await anonymous(api.post("/api/v1/auth/otp/verify")).send({ phone: phoneLocal, code });
  expectStatus(res, 200);
  return cookiesOf(res);
}

/** Staff account created directly in the database (enrolled in TOTP) + a STAFF session. */
export async function createStaff(
  app: NestExpressApplication,
  api: ReturnType<typeof request>,
  email: string,
  role: Role,
): Promise<Jar> {
  const prisma = app.get(PrismaService);
  const field = app.get(FieldCipher);
  const mfa = app.get(MfaCipher);
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  await prisma.user.create({
    data: {
      email: field.encrypt(email.toLowerCase()),
      fullName: `Staff ${role}`,
      role,
      passwordHash: await hashPassword(STAFF_PASSWORD),
      mfaEnabled: true,
      mfaSecretEnc: mfa.seal(secret),
    },
  });
  const login = await anonymous(api.post("/api/v1/staff/auth/login")).send({
    email,
    password: STAFF_PASSWORD,
  });
  expectStatus(login, 200);
  const res = await anonymous(api.post("/api/v1/staff/auth/mfa")).send({
    ticket: login.body.data.ticket,
    code: totpAt(secret, currentStep()),
  });
  expectStatus(res, 200);
  return cookiesOf(res);
}

export function expectStatus(res: request.Response, status: number): void {
  if (res.status !== status)
    throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
}
