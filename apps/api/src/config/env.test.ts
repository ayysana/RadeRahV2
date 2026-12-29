import { describe, expect, it } from "@jest/globals";
import { envSchema, validateEnv } from "./env.js";

const base = { DATABASE_URL: "postgresql://u:p@db:5432/app" };

describe("environment validation", () => {
  it("applies development defaults", () => {
    const env = validateEnv(base);
    expect(env.NODE_ENV).toBe("development");
    expect(env.PORT).toBe(4000);
    expect(env.DATABASE_POOL_MAX).toBe(10);
    expect(env.TRUST_PROXY).toBe(false);
  });

  it("coerces numeric/boolean strings", () => {
    const env = validateEnv({ ...base, PORT: "4100", DATABASE_POOL_MAX: "25", TRUST_PROXY: "true" });
    expect(env.PORT).toBe(4100);
    expect(env.DATABASE_POOL_MAX).toBe(25);
    expect(env.TRUST_PROXY).toBe(true);
  });

  it("rejects a non-postgres database url and unknown environments", () => {
    expect(() => validateEnv({ DATABASE_URL: "mysql://x" })).toThrow(/DATABASE_URL/);
    expect(() => validateEnv({ ...base, NODE_ENV: "staging" })).toThrow(/NODE_ENV/);
    expect(() => validateEnv({ ...base, PORT: "abc" })).toThrow(/PORT/);
  });

  it("rejects insecure production configuration", () => {
    const prod = { ...base, NODE_ENV: "production" };
    expect(() => validateEnv(prod)).toThrow(/CORS allow-list/);
    expect(() => validateEnv({ ...prod, CORS_ORIGINS: "*" })).toThrow(/wildcard/);
    expect(() => validateEnv({ ...prod, CORS_ORIGINS: "http://raderah.ir" })).toThrow(/https:\/\/ origin/);
  });

  it("accepts a hardened production configuration", () => {
    const env = validateEnv({ ...base, NODE_ENV: "production", CORS_ORIGINS: "https://raderah.ir, https://www.raderah.ir" });
    expect(env.NODE_ENV).toBe("production");
    expect(envSchema.safeParse({ ...base, NODE_ENV: "production", CORS_ORIGINS: "https://raderah.ir" }).success).toBe(true);
  });

  it("reports every problem at once", () => {
    try {
      validateEnv({ NODE_ENV: "production", DATABASE_URL: "sqlite://x", CORS_ORIGINS: "*" });
      throw new Error("should have thrown");
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).toMatch(/DATABASE_URL/);
      expect(msg).toMatch(/wildcard/);
    }
  });
});
