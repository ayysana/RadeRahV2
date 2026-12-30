import { describe, expect, it } from "@jest/globals";
import { FieldCipher, FieldCipherError, randomBase64Key } from "./field-cipher.js";
import {
  base32Decode,
  base32Encode,
  currentStep,
  generateTotpSecret,
  otpauthUri,
  totpAt,
  TOTP_STEP_SECONDS,
  verifyTotp,
} from "./totp.js";

const key = randomBase64Key();

describe("FieldCipher (deterministic AES-256-GCM)", () => {
  it("round-trips values and never stores plaintext", () => {
    const cipher = new FieldCipher(key);
    const sealed = cipher.encrypt("+989121234567");
    expect(sealed).toMatch(/^v1\./);
    expect(sealed).not.toContain("989121234567");
    expect(cipher.decrypt(sealed)).toBe("+989121234567");
  });

  it("is deterministic for the same key/value (equality lookups, unique index) and differs across keys", () => {
    const a = new FieldCipher(key);
    const b = new FieldCipher(key);
    expect(a.encrypt("student@example.com")).toBe(b.encrypt("student@example.com"));
    expect(a.encrypt("student@example.com")).not.toBe(
      new FieldCipher(randomBase64Key()).encrypt("student@example.com"),
    );
    expect(a.encrypt("a@b.com")).not.toBe(a.encrypt("c@b.com"));
  });

  it("rejects ciphertext tampering (GCM auth tag)", () => {
    const cipher = new FieldCipher(key);
    const sealed = cipher.encrypt("09121234567");
    const [, iv, ct, tag] = sealed.split(".");
    const flipped = ct[0] === ct[0].toLowerCase() ? ct.toUpperCase() : ct.toLowerCase();
    expect(() => cipher.decrypt(`v1.${iv}.${flipped}.${tag}`)).toThrow(FieldCipherError);
    // a truncated tag (a valid prefix) must never verify
    expect(() => cipher.decrypt(`v1.${iv}.${ct}.${tag.slice(0, -2)}`)).toThrow(FieldCipherError);
    expect(() => cipher.decrypt(`v1.${iv}.${ct}.${tag}`)).not.toThrow();
    // sealed with another key (key loss/rotation) → the typed error callers degrade on
    expect(() => new FieldCipher(randomBase64Key()).decrypt(sealed)).toThrow(FieldCipherError);
  });

  it("requires exactly 32 bytes of key material", () => {
    expect(() => new FieldCipher(Buffer.from("short").toString("base64"))).toThrow(/32 bytes/);
    expect(() => new FieldCipher("")).toThrow();
  });
});

describe("base32", () => {
  it("encodes/decodes RFC 4648 test vectors", () => {
    // unpadded canonical form (what otpauth URIs expect); padding is tolerated on decode
    expect(base32Encode(Buffer.from("f"))).toBe("MY");
    expect(base32Encode(Buffer.from("fo"))).toBe("MZXQ");
    expect(base32Encode(Buffer.from("foobar"))).toBe("MZXW6YTBOI");
    expect(base32Decode("MY======").toString()).toBe("f");
    expect(base32Decode("MZXW6YTBOI======").toString()).toBe("foobar");
    expect(base32Decode("mzx w6yt boi")).toEqual(Buffer.from("foobar"));
    expect(() => base32Decode("1nval!d")).toThrow(/base32/);
  });

  it("generates 160-bit secrets", () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(secret)).toHaveLength(20);
  });
});

describe("TOTP (RFC 6238, HMAC-SHA-1)", () => {
  // RFC 6238 Appendix B: SHA1 key "12345678901234567890" (ASCII) → 8 digits; we emit the last 6
  const secret = base32Encode(Buffer.from("12345678901234567890"));
  const vectors: Array<[number, string]> = [
    [59, "94287082"],
    [1111111109, "07081804"],
    [1234567890, "89005924"],
    [2000000000, "69279037"],
    [20000000000, "65353130"],
  ];
  it.each(vectors)("matches the RFC vector at %s", (seconds, eightDigits) => {
    expect(totpAt(secret, Math.floor(seconds / TOTP_STEP_SECONDS))).toBe(eightDigits.slice(-6));
  });

  it("otpauth URI carries issuer, secret, SHA1, 6 digits, 30 s", () => {
    const uri = new URL(otpauthUri("RadeRah", "staff@example.com", secret));
    expect(uri.protocol).toBe("otpauth:");
    expect(uri.host).toBe("totp");
    expect(decodeURIComponent(uri.pathname)).toBe("/RadeRah:staff@example.com");
    expect(uri.searchParams.get("secret")).toBe(secret);
    expect(uri.searchParams.get("digits")).toBe("6");
    expect(uri.searchParams.get("period")).toBe("30");
    expect(uri.searchParams.get("algorithm")).toBe("SHA1");
  });

  it("accepts the current step and ±1 step, rejects other codes", () => {
    const now = 1_700_000_000_000;
    const step = currentStep(now);
    expect(verifyTotp(secret, totpAt(secret, step), 1, now)).toBe(step);
    expect(verifyTotp(secret, totpAt(secret, step - 1), 1, now)).toBe(step - 1);
    expect(verifyTotp(secret, totpAt(secret, step + 1), 1, now)).toBe(step + 1);
    expect(verifyTotp(secret, totpAt(secret, step + 2), 1, now)).toBeNull();
    expect(verifyTotp(secret, "12345", 1, now)).toBeNull();
    expect(verifyTotp(secret, "abcdef", 1, now)).toBeNull();
  });
});
