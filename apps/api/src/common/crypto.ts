import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Cryptographically random opaque token (url-safe base64, no padding). */
export const randomToken = (bytes = 32): string => randomBytes(bytes).toString("base64url");

/** Cryptographically random numeric code (OTP) with uniform distribution via rejection sampling. */
export const randomDigits = (length = 6): string => {
  const max = 10 ** length;
  const limit = Math.floor(0x1_0000_0000 / max) * max; // largest multiple of `max` below 2^32
  let n: number;
  do {
    n = randomBytes(4).readUInt32BE(0);
  } while (n >= limit);
  return String(n % max).padStart(length, "0");
};

/** SHA-256 hex digest — for session/CSRF/OTP-request tokens that must not be stored raw. */
export const sha256 = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");

/** HMAC-SHA-256 hex digest with a server-side secret (OTP codes). */
export const hmacSha256 = (secret: string, value: string): string =>
  createHmac("sha256", secret).update(value, "utf8").digest("hex");

/** Constant-time string comparison for digests and codes. */
export const safeEqual = (a: string, b: string): boolean => {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  return ba.length === bb.length && timingSafeEqual(ba, bb);
};

/** Masks a phone number for logs: 0912***4567 */
export const maskPhone = (phone: string): string =>
  phone.length >= 7 ? `${phone.slice(0, 4)}***${phone.slice(-4)}` : "***";

/** Masks an email for logs: a***@domain */
export const maskEmail = (email: string): string => {
  const [local, domain] = email.split("@");
  return domain && local ? `${local[0]}***@${domain}` : "***";
};
