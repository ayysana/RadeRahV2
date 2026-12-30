import { describe, expect, it } from "vitest";
import type { PrincipalDto } from "@raderah/shared";
import { deriveUser, isLegacyDemoId, type User } from "./store";

const principal = (over: Partial<PrincipalDto> = {}): PrincipalDto => ({
  id: "cuid-1",
  fullName: "نگار موسوی",
  role: "STUDENT",
  status: "ACTIVE",
  phone: "09121234567",
  email: null,
  mfaEnabled: false,
  sessionKind: "STUDENT",
  createdAt: "2026-12-01T00:00:00.000Z",
  ...over,
});

describe("store identity (derived from the real principal)", () => {
  it("is null without a principal", () => {
    expect(deriveUser(null, undefined)).toBeNull();
  });

  it("creates a local record for a new account with no enrolments (money never lives in the browser)", () => {
    expect(deriveUser(principal(), undefined)).toMatchObject({ id: "cuid-1", name: "نگار موسوی", email: "", phone: "09121234567", role: "user", enrolled: [] });
    expect(deriveUser(principal(), undefined)).not.toHaveProperty("balance");
    expect(deriveUser(principal(), undefined)).not.toHaveProperty("history");
  });

  it("keeps the local record but takes name/e-mail/role from the server and enrolments from the argument", () => {
    const record: User = { id: "cuid-1", name: "old", email: "old@x.ir", phone: null, role: "user", enrolled: ["c1"], joined: 1 };
    const u = deriveUser(principal({ fullName: "نگار", email: "new@x.ir" }), record, ["c2"]);
    expect(u).toMatchObject({ name: "نگار", email: "new@x.ir", enrolled: ["c2"], joined: 1 });
  });

  it("maps staff roles to the admin UI role and marks suspended accounts", () => {
    expect(deriveUser(principal({ role: "ADMIN" }), undefined)!.role).toBe("admin");
    expect(deriveUser(principal({ role: "EDITOR" }), undefined)!.role).toBe("admin");
    expect(deriveUser(principal({ status: "SUSPENDED" }), undefined)!.blocked).toBe(true);
    expect(deriveUser(principal(), undefined)!.blocked).toBe(false);
  });

  it("legacy demo identities from preview builds are dropped", () => {
    expect(isLegacyDemoId("u-admin")).toBe(true);
    expect(isLegacyDemoId("u-demo")).toBe(true);
    expect(isLegacyDemoId("cuid-1")).toBe(false);
  });
});
