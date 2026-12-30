import { Controller, Get, Inject, Res } from "@nestjs/common";
import type { Response } from "express";
import { AppConfigService } from "../config/index.js";
import { ok } from "../common/index.js";
import { Public } from "../auth/principal.js";
import { PrismaService } from "../prisma/index.js";
import { RateLimitService } from "../ratelimit/index.js";
import { StorageService } from "../storage/index.js";

interface Check {
  name: string;
  status: "ok" | "fail";
  latencyMs?: number;
  error?: string;
}

/** Liveness + readiness. Both are unauthenticated and excluded from request logging. */
@Public()
@Controller({ path: "health" })
export class HealthController {
  constructor(
    private readonly config: AppConfigService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    private readonly rateLimit: RateLimitService,
    private readonly storage: StorageService,
  ) {}

  /** Liveness: the process is up and can serve traffic (no dependency checks). */
  @Get()
  live() {
    return ok({
      status: "ok",
      service: "raderah-api",
      version: this.config.appVersion,
      environment: this.config.nodeEnv,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  }

  /** Readiness: every hard dependency answers. 503 when any check fails so probes stop traffic. */
  @Get("ready")
  async ready(@Res({ passthrough: true }) res: Response) {
    const checks: Check[] = [];
    const t0 = performance.now();
    const dbOk = await this.prisma.ping();
    checks.push({
      name: "database",
      status: dbOk ? "ok" : "fail",
      latencyMs: Math.round(performance.now() - t0),
    });
    if (this.rateLimit.isShared) {
      // shared rate limits are a hard dependency in production (security control)
      const t1 = performance.now();
      const redisOk = await this.rateLimit.ping();
      checks.push({
        name: "redis",
        status: redisOk ? "ok" : "fail",
        latencyMs: Math.round(performance.now() - t1),
      });
    }
    if (this.storage.driver === "s3") {
      // object storage backs downloads; a short probe tells orchestrators when it is unreachable
      const t2 = performance.now();
      const s = await this.storage.check();
      checks.push({ name: "storage", status: s.ok ? "ok" : "fail", latencyMs: Math.round(performance.now() - t2), error: s.error });
    }
    const ready = checks.every((c) => c.status === "ok");
    if (!ready) res.status(503);
    return ok({ status: ready ? "ready" : "unavailable", checks });
  }
}
