import { describe, expect, it } from "@jest/globals";
import { randomBase64Key } from "../crypto/index.js";
import { envSchema, validateEnv } from "./env.js";

const KEY = randomBase64Key();
const OTHER_KEY = randomBase64Key();
const base = {
  DATABASE_URL: "postgresql://u:p@db:5432/app",
  OTP_HMAC_SECRET: "x".repeat(40),
  MFA_ENCRYPTION_KEY: KEY,
  FIELD_ENCRYPTION_KEY: OTHER_KEY,
};

describe("environment validation", () => {
  it("applies development defaults", () => {
    const env = validateEnv(base);
    expect(env.NODE_ENV).toBe("development");
    expect(env.PORT).toBe(4000);
    expect(env.DATABASE_POOL_MAX).toBe(10);
    expect(env.TRUST_PROXY).toBe(false);
    expect(env.REDIS_URL).toBe("");
    expect(env.SMS_PROVIDER).toBe("console");
    expect(env.PUBLIC_WEB_URL).toBe("http://localhost:3000");
  });

  it("coerces numeric/boolean strings", () => {
    const env = validateEnv({
      ...base,
      PORT: "4100",
      DATABASE_POOL_MAX: "25",
      TRUST_PROXY: "true",
      SESSION_TTL_HOURS: "48",
    });
    expect(env.PORT).toBe(4100);
    expect(env.DATABASE_POOL_MAX).toBe(25);
    expect(env.TRUST_PROXY).toBe(true);
    expect(env.SESSION_TTL_HOURS).toBe(48);
  });

  it("rejects a non-postgres database url and unknown environments", () => {
    expect(() => validateEnv({ ...base, DATABASE_URL: "mysql://x" })).toThrow(/DATABASE_URL/);
    expect(() => validateEnv({ ...base, NODE_ENV: "staging" })).toThrow(/NODE_ENV/);
    expect(() => validateEnv({ ...base, PORT: "abc" })).toThrow(/PORT/);
    expect(() => validateEnv({ ...base, DATABASE_URL: "sqlite://x" })).toThrow(/DATABASE_URL/);
  });

  it("requires strong secrets: HMAC length, base64 32-byte keys", () => {
    expect(() => validateEnv({ ...base, OTP_HMAC_SECRET: "short" })).toThrow(/OTP_HMAC_SECRET/);
    expect(() => validateEnv({ ...base, MFA_ENCRYPTION_KEY: "not-base64-of-32-bytes" })).toThrow(
      /MFA_ENCRYPTION_KEY/,
    );
    expect(() => validateEnv({ ...base, FIELD_ENCRYPTION_KEY: "" })).toThrow(/FIELD_ENCRYPTION_KEY/);
    expect(envSchema.safeParse({ DATABASE_URL: base.DATABASE_URL }).success).toBe(false);
  });

  it("rejects insecure production configuration", () => {
    const prod = { ...base, NODE_ENV: "production" };
    expect(() => validateEnv(prod)).toThrow(/Redis/);
    expect(() => validateEnv(prod)).toThrow(/CORS allow-list/);
    expect(() => validateEnv(prod)).toThrow(/kavenegar/);
    expect(() => validateEnv(prod)).toThrow(/TRUST_PROXY/);
    expect(() => validateEnv(prod)).toThrow(/PUBLIC_WEB_URL/);
    expect(() => validateEnv({ ...prod, CORS_ORIGINS: "*" })).toThrow(/wildcard/);
    expect(() => validateEnv({ ...prod, COOKIE_DOMAIN: "raderah.ir" })).toThrow(/COOKIE_DOMAIN/);
    expect(() => validateEnv({ ...prod, CORS_ORIGINS: "http://raderah.ir" })).toThrow(/https:\/\/ origin/);
    expect(() => validateEnv({ ...prod, SMS_PROVIDER: "console" })).toThrow(/console\/mock are refused/);
    expect(() => validateEnv({ ...prod, MAIL_PROVIDER: "smtp" })).toThrow(/SMTP_HOST/);
    expect(() => validateEnv({ ...prod, PUBLIC_WEB_URL: "http://raderah.ir" })).toThrow(
      /https:\/\/ PUBLIC_WEB_URL/,
    );
  });

  it("refuses the same key for PII and MFA encryption in production", () => {
    const prod = hardened({ MFA_ENCRYPTION_KEY: OTHER_KEY, FIELD_ENCRYPTION_KEY: OTHER_KEY });
    expect(() => validateEnv(prod)).toThrow(/must be different keys/);
  });

  it("accepts a hardened production configuration", () => {
    const env = validateEnv(hardened());
    expect(env.NODE_ENV).toBe("production");
    expect(env.REDIS_URL).toBe("redis://redis:6379/0");
    expect(env.SMS_PROVIDER).toBe("kavenegar");
    expect(env.MAIL_PROVIDER).toBe("smtp");
  });

  it("requires the real SpotPlayer panel API in production (no mock, key, https, no test licences)", () => {
    expect(validateEnv(hardened()).SPOTPLAYER_PROVIDER).toBe("panel");
    expect(() => validateEnv(hardened({ SPOTPLAYER_PROVIDER: "mock" }))).toThrow(/SPOTPLAYER_PROVIDER/);
    expect(() => validateEnv(hardened({ SPOTPLAYER_API_KEY: "" }))).toThrow(/SPOTPLAYER_API_KEY/);
    expect(() => validateEnv(hardened({ SPOTPLAYER_PANEL_URL: "http://panel.spotplayer.ir" }))).toThrow(
      /SPOTPLAYER_PANEL_URL/,
    );
    expect(() => validateEnv(hardened({ SPOTPLAYER_TEST_MODE: "true" }))).toThrow(/SPOTPLAYER_TEST_MODE/);
    expect(validateEnv({ ...base }).SPOTPLAYER_PROVIDER).toBe("mock"); // development default
  });

  it("refuses the in-memory storage driver and missing S3 settings in production", () => {
    expect(() => validateEnv(hardened({ STORAGE_DRIVER: "memory" }))).toThrow(/STORAGE_DRIVER/);
    expect(() => validateEnv(hardened({ S3_BUCKET: "" }))).toThrow(/S3_BUCKET/);
    expect(() => validateEnv(hardened({ S3_ENDPOINT: "http://garage:3900" }))).toThrow(
      /https:\/\/ S3_ENDPOINT/,
    );
    // plaintext to the object store is accepted only on the private network, with an https public endpoint
    // that presigned download links are signed for (served to browsers through nginx)
    const privateNetwork = validateEnv(
      hardened({ S3_ENDPOINT: "http://garage:3900", S3_PUBLIC_ENDPOINT: "https://files.example.test" }),
    );
    expect(privateNetwork.S3_ENDPOINT).toBe("http://garage:3900");
    expect(privateNetwork.S3_PUBLIC_ENDPOINT).toBe("https://files.example.test");
    expect(() =>
      validateEnv(hardened({ S3_ENDPOINT: "http://garage:3900", S3_PUBLIC_ENDPOINT: "http://files.example.test" })),
    ).toThrow(/S3_PUBLIC_ENDPOINT must be an exact https:\/\/ origin/);
    expect(() =>
      validateEnv(hardened({ S3_ENDPOINT: "https://garage:3900", S3_PUBLIC_ENDPOINT: "https://files.example.test/" })),
    ).toThrow(/S3_PUBLIC_ENDPOINT must be an exact https:\/\/ origin/);
    expect(validateEnv({ ...base }).STORAGE_DRIVER).toBe("memory"); // development default
  });

  it("never runs a fake or sandbox gateway in production; a real gateway needs its credential and https", () => {
    expect(validateEnv(hardened()).PAYMENT_PROVIDER).toBe("disabled"); // online payments may be off (wallet only)
    expect(() => validateEnv(hardened({ PAYMENT_PROVIDER: "fake" }))).toThrow(/PAYMENT_PROVIDER/);
    expect(() => validateEnv(hardened({ PAYMENT_SANDBOX: "true" }))).toThrow(/PAYMENT_SANDBOX/);
    expect(() => validateEnv(hardened({ PAYMENT_PROVIDER: "zarinpal" }))).toThrow(/ZARINPAL_MERCHANT_ID/);
    expect(() => validateEnv(hardened({ PAYMENT_PROVIDER: "idpay" }))).toThrow(/IDPAY_API_KEY/);
    expect(() =>
      validateEnv(
        hardened({
          PAYMENT_PROVIDER: "zarinpal",
          ZARINPAL_MERCHANT_ID: "m",
          ZARINPAL_BASE_URL: "http://payment.zarinpal.com",
        }),
      ),
    ).toThrow(/https:\/\/ ZARINPAL_BASE_URL/);
    expect(() =>
      validateEnv(
        hardened({
          PAYMENT_PROVIDER: "idpay",
          IDPAY_API_KEY: "k",
          IDPAY_BASE_URL: "http://api.idpay.ir/v1.1",
        }),
      ),
    ).toThrow(/https:\/\/ IDPAY_BASE_URL/);
    expect(validateEnv(hardened({ PAYMENT_PROVIDER: "idpay", IDPAY_API_KEY: "k" })).PAYMENT_PROVIDER).toBe(
      "idpay",
    );
    expect(validateEnv({ ...base }).PAYMENT_PROVIDER).toBe("disabled"); // development default
  });

  it("reports every problem at once", () => {
    try {
      validateEnv({
        ...base,
        NODE_ENV: "production",
        CORS_ORIGINS: "*",
        PUBLIC_WEB_URL: "http://raderah.ir",
        MFA_ENCRYPTION_KEY: OTHER_KEY,
      });
      throw new Error("should have thrown");
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).toMatch(/REDIS_URL/);
      expect(msg).toMatch(/wildcard/);
      expect(msg).toMatch(/kavenegar/);
      expect(msg).toMatch(/MAIL_PROVIDER/);
      expect(msg).toMatch(/TRUST_PROXY/);
      expect(msg).toMatch(/PUBLIC_WEB_URL/);
      expect(msg).toMatch(/must be different keys/);
    }
  });
  it("production refuses the local-directory and in-memory storage drivers (objects must survive a re-deploy)", () => {
    expect(() => validateEnv(hardened({ STORAGE_DRIVER: "local" }))).toThrow(/local-directory drivers are refused/);
    expect(() => validateEnv(hardened({ STORAGE_DRIVER: "memory" }))).toThrow(/local-directory drivers are refused/);
  });

  it("the Roomit host allow-list is optional: empty by default (any absolute http(s) link), kept verbatim when set", () => {
    expect(validateEnv(base).ROOMIT_ALLOWED_HOSTS).toBe("");
    expect(validateEnv({ ...base, ROOMIT_ALLOWED_HOSTS: "roomit.ir" }).ROOMIT_ALLOWED_HOSTS).toBe("roomit.ir");
    expect(validateEnv(base).STORAGE_LOCAL_DIR).toBe(".storage");
  });
});

// hoisted after the tests that use it: the production fixture lives below the first describe
function hardened(overrides: Record<string, string> = {}) {
  return {
    ...base,
    NODE_ENV: "production",
    REDIS_URL: "redis://redis:6379/0",
    CORS_ORIGINS: "https://raderah.ir, https://www.raderah.ir",
    TRUST_PROXY: "true",
    SMS_PROVIDER: "kavenegar",
    KAVENEGAR_API_KEY: "kavenegar-test-key",
    KAVENEGAR_OTP_TEMPLATE: "raderah-otp",
    MAIL_PROVIDER: "smtp",
    SMTP_HOST: "smtp.example.com",
    SPOTPLAYER_PROVIDER: "panel",
    SPOTPLAYER_API_KEY: "spotplayer-test-key",
    STORAGE_DRIVER: "s3",
    S3_ENDPOINT: "https://garage:3900",
    S3_BUCKET: "raderah",
    S3_ACCESS_KEY_ID: "s3-test-key",
    S3_SECRET_ACCESS_KEY: "s3-test-secret",
    PUBLIC_WEB_URL: "https://raderah.ir",
    ...overrides,
  };
}
