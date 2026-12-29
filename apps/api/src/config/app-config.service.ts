import { Injectable } from "@nestjs/common";
import { validateEnv, type Env } from "./env.js";

/** Typed, immutable view of the validated environment (no direct process.env access elsewhere). */
@Injectable()
export class AppConfigService {
  readonly env: Env;

  constructor() {
    // ConfigModule (loaded first) merges .env into the environment; re-running the same validator keeps
    // this service self-contained and guarantees the same hardening rules for every consumer.
    this.env = validateEnv({ ...process.env });
  }

  get nodeEnv(): Env["NODE_ENV"] {
    return this.env.NODE_ENV;
  }
  get isProduction(): boolean {
    return this.env.NODE_ENV === "production";
  }
  get isTest(): boolean {
    return this.env.NODE_ENV === "test";
  }
  get port(): number {
    return this.env.PORT;
  }
  get host(): string {
    return this.env.HOST;
  }
  get logLevel(): Env["LOG_LEVEL"] {
    return this.env.LOG_LEVEL;
  }
  get appVersion(): string {
    return this.env.APP_VERSION;
  }
  get databaseUrl(): string {
    return this.env.DATABASE_URL;
  }
  get databasePoolMax(): number {
    return this.env.DATABASE_POOL_MAX;
  }
  get statementTimeoutMs(): number {
    return this.env.DATABASE_STATEMENT_TIMEOUT_MS;
  }
  get queryTimeoutMs(): number {
    return this.env.DATABASE_QUERY_TIMEOUT_MS;
  }
  get trustProxy(): boolean | number {
    const v = this.env.TRUST_PROXY;
    return v ? 1 : false; // one trusted hop (the reverse proxy)
  }
  get corsOrigins(): string[] {
    const list = this.env.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean);
    return list.length ? list : ["http://localhost:3000", "http://127.0.0.1:3000"];
  }
  get corsMaxAgeSeconds(): number {
    return this.env.CORS_MAX_AGE_SECONDS;
  }
}
