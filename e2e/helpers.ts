/**
 * Shared E2E helpers. Everything here drives the real UI or reads what the development
 * providers printed to the API's log (OTP codes); nothing reaches into the application.
 */
import { createHmac } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { expect, type Page } from "@playwright/test";
export { expect } from "@playwright/test";
export { test, withoutGoogleFonts } from "./fixtures";

export const SETUP_DIR = "e2e/.setup";
export const STUDENT_STATE = `${SETUP_DIR}/student.json`;
export const STAFF_STATE = `${SETUP_DIR}/staff.json`;

export interface SetupState {
  apiPid: number;
  inviteUrl: string;
  staffEmail: string;
  course: string;
  price: number;
  apiLog: string;
  /** written after the enrolment journey so later tests can compute TOTP codes */
  totpSecret?: string;
}

export const setupState = (): SetupState => JSON.parse(readFileSync(`${SETUP_DIR}/state.json`, "utf8"));

export const saveState = (patch: Partial<SetupState>): void =>
  writeFileSync(`${SETUP_DIR}/state.json`, JSON.stringify({ ...setupState(), ...patch }, null, 2));

/** The newest OTP the console SMS provider printed for this phone (polls: the SMS is sent after the response). */
export async function lastOtp(phone: string, after = 0): Promise<string> {
  const { apiLog } = setupState();
  for (let i = 0; i < 60; i++) {
    const log = existsSync(apiLog) ? readFileSync(apiLog, "utf8") : "";
    const re = new RegExp(`\\[DEV SMS\\] ${phone}[^\\n]*\\n[^\\n]*?(\\d{6})`, "g");
    const codes = [...log.slice(after).matchAll(re)].map((m) => m[1]!);
    if (codes.length) return codes.at(-1)!;
    await sleep(100);
  }
  throw new Error(`no OTP printed for ${phone}`);
}

/** Current size of the API log — pass as `after` so only codes requested from now on count. */
export const logMark = (): number =>
  existsSync(setupState().apiLog) ? readFileSync(setupState().apiLog).length : 0;

/* ───────────── TOTP (RFC 6238, SHA-1, 30 s, 6 digits) — the same algorithm the API verifies ───────────── */

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

const base32 = (s: string): Buffer => {
  let bits = "";
  for (const ch of s.replace(/=+$/, "").toUpperCase()) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) throw new Error(`bad base32: ${s}`);
    bits += v.toString(2).padStart(5, "0");
  }
  return Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
};

export const totp = (secret: string, step = Math.floor(Date.now() / 1000 / 30)): string => {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", base32(secret)).update(buf).digest();
  const offset = digest.at(19)! & 0x0f;
  const code =
    ((digest.at(offset)! & 0x7f) << 24) |
    (digest.at(offset + 1)! << 16) |
    (digest.at(offset + 2)! << 8) |
    digest.at(offset + 3)!;
  return String(code % 1_000_000).padStart(6, "0");
};

/* ───────────── student journeys ───────────── */

export const STUDENT_PHONE = "09120000071";
export const STUDENT_NAME = "آزمون رَدِ راه";

/** Student sign-in through the UI: phone → code (from the console provider) → name (first time). */
export async function signUpStudent(page: Page, phone = STUDENT_PHONE, name = STUDENT_NAME): Promise<void> {
  await page.goto("/#/");
  await page.getByRole("link", { name: "شروع رایگان" }).first().click();
  await expect(page).toHaveURL(/#\/signup/);
  const mark = logMark();
  await page.getByPlaceholder("۰۹۱۲۱۲۳۴۵۶۷").fill(phone);
  await page.getByRole("button", { name: "دریافت کد تایید" }).click();
  await expect(page.getByPlaceholder("••••••")).toBeVisible();
  await page.getByPlaceholder("••••••").fill(await lastOtp(phone, mark));
  await page.locator("form button[type=submit]").click(); // «تایید» on the sign-up form
  await page.getByPlaceholder("مثلاً نگار موسوی").fill(name);
  await page.locator("form button[type=submit]").click(); // «ساخت حساب»
  await expect(page).toHaveURL(/#\/dashboard/);
}

/** Opens a signed-in context with the saved student session (falls back to a fresh sign-up). */
export async function openStudent(page: Page): Promise<void> {
  await page.goto("/#/");
  if (await page.getByRole("link", { name: /اعلان|داشبورد|پنل/ }).count()) return;
  await signUpStudent(page);
}

/* ───────────── assertions ───────────── */

/** The UI's number format (see src/lib/data.ts `num`): Persian digits and the Persian thousands separator. */
const FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
export const fa = (n: number): string =>
  String(Math.round(n))
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",")
    .replace(/[0-9]/g, (d) => FA_DIGITS[+d]!)
    .replace(/,/g, "٬");
