import { afterEach, describe, expect, it, jest } from "@jest/globals";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../app.module.js";
import { configureHttp } from "../app.setup.js";
import { AppConfigService } from "../config/index.js";
import { PrismaModule, PrismaService } from "../prisma/index.js";
import { createTestApp } from "../../test/app.helper.js";

process.env.LOG_LEVEL = "fatal";

describe("health & readiness (integration, real PostgreSQL)", () => {
  let app: INestApplication | undefined;
  const close = async () => {
    await app?.close();
    app = undefined;
  };

  afterEach(close);

  it("GET /api/v1/health is public and reports liveness", async () => {
    app = await createTestApp();
    const res = await request(app.getHttpServer()).get("/api/v1/health").expect(200);
    expect(res.body.data.status).toBe("ok");
    // the deployed revision and environment are deliberately NOT disclosed publicly (B18)
    expect(res.body.data.version).toBeUndefined();
    expect(res.body.data.environment).toBeUndefined();
    expect(res.headers["x-request-id"]).toBeTruthy();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("GET /api/v1/health/ready is 200 when the database answers", async () => {
    app = await createTestApp();
    const res = await request(app.getHttpServer()).get("/api/v1/health/ready").expect(200);
    expect(res.body.data.status).toBe("ready");
    expect(res.body.data.checks).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "database", status: "ok" })]),
    );
    // Redis is a hard dependency only when configured (production always configures it)
    if (process.env.REDIS_URL)
      expect(res.body.data.checks).toEqual(
        expect.arrayContaining([expect.objectContaining({ name: "redis", status: "ok" })]),
      );
  });

  it("GET /api/v1/health/ready is 503 when the database is unreachable (liveness stays 200)", async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const prisma = moduleRef.select(PrismaModule).get(PrismaService, { strict: false });
    // Deterministic outage: the real one (stopped PostgreSQL → 503) is covered by scripts/smoke.sh
    jest.spyOn(prisma, "ping").mockResolvedValue(false);
    const broken = moduleRef.createNestApplication({ logger: false });
    configureHttp(broken, broken.get(AppConfigService));
    await broken.init();
    app = broken;
    const res = await request(broken.getHttpServer()).get("/api/v1/health/ready").expect(503);
    expect(res.body.data.status).toBe("unavailable");
    expect(res.body.data.checks[0].status).toBe("fail");
    await request(broken.getHttpServer()).get("/api/v1/health").expect(200);
  });

  it("unknown routes use the standard error envelope", async () => {
    app = await createTestApp();
    const res = await request(app.getHttpServer()).get("/api/v1/does-not-exist").expect(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
    expect(res.body.error.requestId).toBeTruthy();
    expect(app.get(AppConfigService).isTest).toBe(true);
  });

  it("CORS: allowed origin gets credentials headers, other origins get none", async () => {
    app = await createTestApp();
    const allowed = await request(app.getHttpServer())
      .options("/api/v1/health")
      .set("Origin", "http://localhost:3000")
      .set("Access-Control-Request-Method", "GET")
      .expect(204);
    expect(allowed.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
    expect(allowed.headers["access-control-allow-credentials"]).toBe("true");
    const denied = await request(app.getHttpServer())
      .options("/api/v1/health")
      .set("Origin", "https://evil.example")
      .set("Access-Control-Request-Method", "GET")
      .expect(204);
    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
  });
});
