import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import request from "supertest";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { createTestApp, createTestAppWithDb, resetDb } from "../../test/app.helper.js";
import { cookieHeader, createStaff, expectStatus, withSession } from "../../test/http.helpers.js";
import { PrismaService } from "../prisma/index.js";
import { RateLimitService } from "../ratelimit/index.js";
import { SETTING_DEFS, SettingsService } from "./index.js";

process.env.LOG_LEVEL = "fatal";

describe("system settings (integration, real PostgreSQL)", () => {
  let app: Awaited<ReturnType<typeof createTestAppWithDb>> | undefined;
  let settings: SettingsService;

  beforeEach(async () => {
    app = await createTestAppWithDb();
    settings = app.get(SettingsService);
  });
  afterEach(async () => {
    await app?.close();
  });

  it("ensureDefaults inserts every registered key once and is idempotent", async () => {
    // this helper builds the module graph without running lifecycle hooks (the HTTP suite below covers boot)
    expect(await settings.ensureDefaults("test")).toBe(Object.keys(SETTING_DEFS).length);
    expect(await settings.ensureDefaults("test")).toBe(0);
    expect(await app!.prisma.systemSetting.count()).toBe(Object.keys(SETTING_DEFS).length);
  });

  it("get returns typed defaults and then persisted values (with cache invalidation)", async () => {
    expect(await settings.get("SITE_NAME")).toBe("رَدِ راه");
    await settings.set("SITE_NAME", "رَدِ راه تست", "tester");
    expect(await settings.get("SITE_NAME")).toBe("رَدِ راه تست");
    const row = await app!.prisma.systemSetting.findUniqueOrThrow({ where: { key: "site.name" } });
    expect(row.value).toBe("رَدِ راه تست");
    expect(row.updatedBy).toBe("tester");
  });

  it("rejects values that violate the registered schema", async () => {
    await expect(settings.set("SITE_CONTACT_EMAIL", "not-an-email")).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
    });
  });

  it("publicValues exposes only keys flagged isPublic (and answers defaults for missing rows)", async () => {
    expect((await settings.publicValues())["site.name"]).toBe("رَدِ راه"); // no row yet → registered default
    await settings.ensureDefaults("test");
    const pub = await settings.publicValues();
    expect(pub["site.name"]).toBe("رَدِ راه");
    expect(Object.keys(pub).length).toBe(Object.values(SETTING_DEFS).filter((d) => d.isPublic).length);
  });
});

describe("settings API (HTTP)", () => {
  let app: NestExpressApplication;
  let api: ReturnType<typeof request>;
  let prisma: PrismaService;
  let rl: RateLimitService;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    rl = app.get(RateLimitService);
    api = request(app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await resetDb(prisma);
    await rl.clear();
  });

  it("the HTTP app inserts every registered key while booting (new keys never need a re-seed)", async () => {
    const fresh = await createTestApp(); // a fresh instance whose boot ran before any reset
    try {
      expect(await fresh.get(PrismaService).systemSetting.count()).toBe(Object.keys(SETTING_DEFS).length);
    } finally {
      await fresh.close();
    }
  });

  it("public values, the admin list with defaults, validated updates, RBAC and an audit row", async () => {
    const pub = await api.get("/api/v1/settings");
    expectStatus(pub, 200);
    expect(pub.body.data["site.name"]).toBe("رَدِ راه");
    expect(pub.body.data["wallet.welcomeBonusToman"]).toBe(50_000);

    expect((await api.get("/api/v1/admin/settings")).status).toBe(401);
    const editor = await createStaff(app, api, "ed@example.com", "EDITOR");
    expect((await withSession(api.get("/api/v1/admin/settings"), editor)).status).toBe(403); // editors cannot read settings
    const admin = await createStaff(app, api, "admin@example.com", "ADMIN");
    const root = await createStaff(app, api, "root@example.com", "SUPER_ADMIN"); // only SUPER_ADMIN changes settings
    const list = await withSession(api.get("/api/v1/admin/settings"), admin);
    expectStatus(list, 200);
    expect(list.body.data).toHaveLength(Object.keys(SETTING_DEFS).length);
    expect(list.body.data.map((r: { key: string }) => r.key)).toContain("wallet.welcomeBonusToman");
    expect(list.body.data.find((r: { key: string }) => r.key === "payment.minTopupToman")).toMatchObject({
      value: 10_000,
      kind: "number",
      group: "billing",
    });

    expect(
      (
        await withSession(api.patch("/api/v1/admin/settings"), root).send({
          key: "wallet.welcomeBonusToman",
          value: "lots",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await withSession(api.patch("/api/v1/admin/settings"), root).send({
          key: "wallet.welcomeBonusToman",
          value: -5,
        })
      ).status,
    ).toBe(400);
    expect(
      (await withSession(api.patch("/api/v1/admin/settings"), root).send({ key: "not.a.key", value: 1 }))
        .status,
    ).toBe(400);
    expect(
      (
        await withSession(api.patch("/api/v1/admin/settings"), editor).send({
          key: "wallet.welcomeBonusToman",
          value: 75_000,
        })
      ).status,
    ).toBe(403);

    // ADMIN can read settings but not change them
    expect(
      (
        await withSession(api.patch("/api/v1/admin/settings"), admin).send({
          key: "wallet.welcomeBonusToman",
          value: 75_000,
        })
      ).status,
    ).toBe(403);

    const updated = await withSession(api.patch("/api/v1/admin/settings"), root).send({
      key: "wallet.welcomeBonusToman",
      value: 75_000,
    });
    expectStatus(updated, 200);
    expect(updated.body.data).toEqual({ key: "wallet.welcomeBonusToman", value: 75_000 });
    expect(
      (await withSession(api.get("/api/v1/admin/settings"), admin)).body.data.find(
        (r: { key: string }) => r.key === "wallet.welcomeBonusToman",
      ).value,
    ).toBe(75_000);
    expect((await api.get("/api/v1/payments/config")).body.data.welcomeBonusToman).toBe(75_000); // the cache was dropped
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "settings.updated" } });
    expect(audit).toMatchObject({ entityId: "wallet.welcomeBonusToman" });
    expect(audit.actorId).toBe(
      (await api.get("/api/v1/auth/me").set("Cookie", cookieHeader(root))).body.data.user.id,
    );
  });
});
