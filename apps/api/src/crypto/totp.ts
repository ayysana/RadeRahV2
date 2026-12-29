import { createHmac, randomBytes } from "node:crypto";

/** RFC 6238 TOTP (HMAC-SHA-1, 30 s step, 6 digits) — the standard every authenticator app implements. */
export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export const base32Encode = (buf: Buffer): string => {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
};

export const base32Decode = (encoded: string): Buffer => {
  const clean = encoded.toUpperCase().replace(/[=\s]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx < 0) throw new Error("invalid base32");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
};

/** New random 160-bit secret (RFC 4226 recommendation), as base32. */
export const generateTotpSecret = (): string => base32Encode(randomBytes(20));

/** TOTP code for a counter (time-step) with HMAC-SHA-1, per RFC 4226 (dynamic truncation). */
export const totpAt = (secretBase32: string, counter: number): string => {
  const key = base32Decode(secretBase32);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", key).update(msg).digest();
  const offset = h[19] & 0x0f;
  const bin = ((h[offset] & 0x7f) << 24) | (h[offset + 1] << 16) | (h[offset + 2] << 8) | h[offset + 3];
  return String(bin % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, "0");
};

export const currentStep = (now = Date.now()): number => Math.floor(now / 1000 / TOTP_STEP_SECONDS);

/**
 * Verify a code for the current step ± `window`. Returns the matched counter (for replay protection)
 * or null. The caller MUST reject counters ≤ the last used counter for the same user.
 */
export const verifyTotp = (
  secretBase32: string,
  code: string,
  window = 1,
  now = Date.now(),
): number | null => {
  if (!/^\d{6}$/.test(code)) return null;
  const step = currentStep(now);
  for (let delta = 0; delta <= window; delta++) {
    for (const sign of delta === 0 ? [1] : [1, -1]) {
      const counter = step - sign * delta;
      if (counter < 0) continue;
      const expected = totpAt(secretBase32, counter);
      if (timingSafeEqualStr(expected, code)) return counter;
    }
  }
  return null;
};

const timingSafeEqualStr = (a: string, b: string): boolean => {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++)
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
};

/** otpauth:// URI for authenticator apps (issuer + account name). */
export const otpauthUri = (issuer: string, account: string, secretBase32: string): string =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secretBase32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_STEP_SECONDS}`;
