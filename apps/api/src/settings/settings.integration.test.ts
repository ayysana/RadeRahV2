import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import { createTestAppWithDb } from "../../test/app.helper.js";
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

  it("publicValues exposes only keys flagged isPublic", async () => {
    await settings.ensureDefaults("test");
    const pub = await settings.publicValues();
    expect(pub["site.name"]).toBe("رَدِ راه");
    expect(Object.keys(pub).length).toBe(Object.values(SETTING_DEFS).filter((d) => d.isPublic).length);
  });
});
