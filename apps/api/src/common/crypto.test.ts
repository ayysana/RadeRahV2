import { describe, expect, it } from "@jest/globals";
import { createHash, createHmac } from "node:crypto";
import { hmacSha256, maskEmail, maskPhone, randomDigits, randomToken, safeEqual, sha256 } from "./crypto.js";

describe("crypto helpers", () => {
  it("generates six-digit codes with leading zeros preserved", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const code = randomDigits();
      expect(code).toMatch(/^\d{6}$/);
      seen.add(code);
    }
    expect(seen.size).toBeGreaterThan(1500); // not a weak PRNG sequence
    expect(randomDigits(4)).toMatch(/^\d{4}$/);
  });

  it("generates url-safe opaque tokens", () => {
    const t = randomToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 bytes base64url without padding
    expect(randomToken()).not.toBe(t);
  });

  it("sha256 / hmac match node primitives", () => {
    expect(sha256("hello")).toBe(createHash("sha256").update("hello").digest("hex"));
    expect(hmacSha256("secret", "123456")).toBe(
      createHmac("sha256", "secret").update("123456").digest("hex"),
    );
    expect(hmacSha256("other", "123456")).not.toBe(hmacSha256("secret", "123456"));
  });

  it("compares in constant time and rejects length mismatch", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "ab")).toBe(false);
  });

  it("masks personal data for logs", () => {
    expect(maskPhone("09121112266")).toBe("0912***2266");
    expect(maskEmail("someone@example.com")).toBe("s***@example.com");
  });
});
