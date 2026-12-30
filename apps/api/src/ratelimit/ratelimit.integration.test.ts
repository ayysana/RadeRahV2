import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { AppConfigService } from "../config/index.js";
import { MemoryRateLimitStore, RateLimitService, RedisRateLimitStore } from "./ratelimit.service.js";

describe("rate limiting", () => {
  let config: AppConfigService;
  const opened: RateLimitService[] = [];
  beforeAll(() => {
    config = new AppConfigService();
  });
  afterAll(async () => {
    for (const rl of opened) await rl.onModuleDestroy();
  });

  const make = () => {
    const rl = new RateLimitService(config);
    opened.push(rl);
    return rl;
  };

  it("allows up to the limit inside a window, then rejects with the remaining wait", async () => {
    const rl = make();
    await rl.clear();
    const results = [];
    for (let i = 0; i < 5; i++) results.push(await rl.consume("test:bucket", 3, 2));
    expect(results.map((r) => r.allowed)).toEqual([true, true, true, false, false]);
    expect(results[3]!.remaining).toBe(0);
    expect(results[3]!.retryAfterSeconds).toBeGreaterThan(0);
    expect(results[3]!.retryAfterSeconds).toBeLessThanOrEqual(2);
    await rl.consume("test:bucket", 3, 2);
  });

  it("lets a window elapse (expired key) and reset() clears the counter", async () => {
    const rl = make();
    await rl.clear();
    await rl.consume("test:reset", 1, 60);
    expect((await rl.consume("test:reset", 1, 60)).allowed).toBe(false);
    await rl.reset("test:reset");
    expect((await rl.consume("test:reset", 1, 60)).allowed).toBe(true);
  });

  it("shares counters between instances when Redis is configured (production topology)", async () => {
    const a = make();
    const b = make();
    expect(a.isShared).toBe(!!config.env.REDIS_URL);
    expect(a.store).toBeInstanceOf(config.env.REDIS_URL ? RedisRateLimitStore : MemoryRateLimitStore);
    await a.clear();
    await a.consume("test:shared", 2, 60);
    expect((await b.consume("test:shared", 2, 60)).allowed).toBe(true);
    expect((await b.consume("test:shared", 2, 60)).allowed).toBe(false);
    expect((await a.consume("test:shared", 2, 60)).allowed).toBe(false);
    expect(await a.ping()).toBe(true);
  });

  it("falls back to local counting when Redis fails (degraded, never fully open) and recovers", async () => {
    if (!config.env.REDIS_URL) return;
    const rl = make();
    await rl.clear();
    const store = rl.store;
    const original = store.hit.bind(store);
    store.hit = () => Promise.reject(new Error("connection refused"));
    expect((await rl.consume("test:degraded", 2, 60)).allowed).toBe(true);
    expect((await rl.consume("test:degraded", 2, 60)).allowed).toBe(true);
    expect((await rl.consume("test:degraded", 2, 60)).allowed).toBe(false);
    expect(rl.degraded).toBe(true);
    store.hit = original;
    expect((await rl.consume("test:degraded", 2, 60)).allowed).toBe(true); // Redis counter was untouched
    expect(rl.degraded).toBe(false);
    expect(await rl.ping()).toBe(true);
  });

  it("isolates keys by prefix (phone ≠ ip ≠ staff login)", async () => {
    const rl = make();
    await rl.clear();
    expect((await rl.consume("otp:req:phone:1", 1, 60)).allowed).toBe(true);
    expect((await rl.consume("otp:req:phone:1", 1, 60)).allowed).toBe(false);
    expect((await rl.consume("otp:req:ip:1", 1, 60)).allowed).toBe(true);
    expect((await rl.consume("staff:login:ip:1", 1, 60)).allowed).toBe(true);
  });
});
