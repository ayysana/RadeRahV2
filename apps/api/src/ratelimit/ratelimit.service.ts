import { Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { Redis } from "ioredis";
import { AppConfigService } from "../config/index.js";

/** namespace of every key the API writes to Redis (rate-limit windows); tools that reset or inspect them use it */
export const RATE_LIMIT_KEY_PREFIX = "raderah:";

export interface RateLimitResult {
  allowed: boolean;
  /** remaining requests in the current window */
  remaining: number;
  /** seconds until the window resets (0 when allowed) */
  retryAfterSeconds: number;
  limit: number;
  windowSeconds: number;
}

/** Fixed-window counter storage. Redis = authoritative, shared by all API replicas. */
export interface RateLimitStore {
  /** Atomically increments the counter for key and (re)sets its TTL on first hit; returns the new count and TTL ms. */
  hit(key: string, windowMs: number): Promise<{ count: number; ttlMs: number }>;
  reset(key: string): Promise<void>;
}

/** Redis implementation (single Lua script → atomic INCR + PEXPIRE). */
const LUA = `
local c = redis.call('INCR', KEYS[1])
if c == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('PTTL', KEYS[1])
return {c, ttl}` as const;

export class RedisRateLimitStore implements RateLimitStore {
  constructor(private readonly redis: Redis) {}

  async hit(key: string, windowMs: number): Promise<{ count: number; ttlMs: number }> {
    const [count, ttl] = (await this.redis.eval(LUA, 1, `rl:${key}`, String(windowMs))) as [number, number];
    return { count, ttlMs: ttl > 0 ? ttl : windowMs };
  }

  async reset(key: string): Promise<void> {
    await this.redis.del(`rl:${key}`);
  }
}

/**
 * In-process fallback for development/tests ONLY. Not shared between replicas — production
 * configuration requires REDIS_URL precisely for that reason (see config/env.ts).
 */
export class MemoryRateLimitStore implements RateLimitStore {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();

  async hit(key: string, windowMs: number): Promise<{ count: number; ttlMs: number }> {
    const now = Date.now();
    const current = this.buckets.get(key);
    if (!current || current.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + windowMs });
      return { count: 1, ttlMs: windowMs };
    }
    current.count += 1;
    return { count: current.count, ttlMs: current.resetAt - now };
  }

  async reset(key: string): Promise<void> {
    this.buckets.delete(key);
  }

  /** test helper */
  clear(): void {
    this.buckets.clear();
  }
}

/**
 * Rate limiting service. Keys are prefixed by purpose; callers pass stable subjects
 * (normalized phone, account id, trusted client IP).
 *
 * Resilience: when Redis is shared but a command fails or times out, the request is counted by a
 * local in-memory bucket instead — the limits stay enforced per replica (degraded, never fully
 * open) and the API never becomes unavailable because Redis is. `ping()`/readiness surface it.
 */
@Injectable()
export class RateLimitService implements OnModuleInit, OnModuleDestroy {
  readonly store: RateLimitStore;
  readonly isShared: boolean;
  private readonly production: boolean;
  private readonly memory = new MemoryRateLimitStore();
  private redis?: Redis;
  /** true while the last evaluation used the local fallback (Redis unreachable) */
  degraded = false;

  constructor(config: AppConfigService) {
    this.production = config.env.NODE_ENV === "production";
    if (config.env.REDIS_URL) {
      this.redis = new Redis(config.env.REDIS_URL, {
        // eager, self-reconnecting connection; commands during an outage fail fast → local fallback
        enableOfflineQueue: false,
        maxRetriesPerRequest: 1,
        connectTimeout: 3_000,
        commandTimeout: 2_000,
        retryStrategy: (times) => Math.min(times * 200, 2_000),
        keyPrefix: RATE_LIMIT_KEY_PREFIX,
      });
      // ioredis emits "error" while reconnecting; without a listener that would crash the process
      this.redis.on("error", () => undefined);
      this.redis.on("ready", () => undefined);
      this.store = new RedisRateLimitStore(this.redis);
      this.isShared = true;
    } else {
      this.store = this.memory;
      this.isShared = false;
    }
  }

  /** Waits briefly for the first Redis connection so boot-time requests use the shared counters. */
  async onModuleInit(): Promise<void> {
    const redis = this.redis;
    if (!redis || redis.status === "ready") return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 3_000);
      redis.once("ready", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  async onModuleDestroy(): Promise<void> {
    if (this.redis) {
      this.redis.disconnect();
      this.redis = undefined;
    }
  }

  /** Consume one unit; returns allowed=false when `limit` is exceeded in `windowSeconds`. */
  async consume(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
    const hit = await this.hitSafe(key, windowSeconds * 1000);
    const allowed = hit.count <= limit;
    return {
      allowed,
      remaining: Math.max(0, limit - hit.count),
      retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(hit.ttlMs / 1000)),
      limit,
      windowSeconds,
    };
  }

  private async hitSafe(key: string, windowMs: number): Promise<{ count: number; ttlMs: number }> {
    if (!this.redis) return this.memory.hit(key, windowMs);
    try {
      const r = await this.store.hit(key, windowMs);
      this.degraded = false;
      return r;
    } catch {
      this.degraded = true;
      return this.memory.hit(key, windowMs);
    }
  }

  async reset(key: string): Promise<void> {
    await this.store.reset(key).catch(() => undefined);
    await this.memory.reset(key);
  }

  /** Test helper: drops every counter (database flush). Refuses to run in production. */
  async clear(): Promise<void> {
    if (this.production)
      throw new Error("RateLimitService.clear() is a test helper and is refused in production");
    this.memory.clear();
    if (this.redis) {
      await this.waitReady(3_000);
      await this.redis.flushdb();
    }
  }

  /** True when the shared Redis store answers (health/readiness reporting). */
  async ping(): Promise<boolean> {
    if (!this.redis) return true;
    try {
      await this.redis.ping();
      return true;
    } catch {
      return false;
    }
  }

  /** redis | memory — which store backs the counters. */
  get kind(): "redis" | "memory" {
    return this.isShared ? "redis" : "memory";
  }

  private async waitReady(timeoutMs: number): Promise<void> {
    const redis = this.redis;
    if (!redis || redis.status === "ready") return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      redis.once("ready", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}
