import { describe, expect, it } from "@jest/globals";
import { generateRecoveryCodes, normalizeRecoveryCode, RECOVERY_CODE_COUNT } from "./mfa.service.js";

describe("recovery codes", () => {
  it("generates ten unique XXXXX-XXXXX codes from the unambiguous alphabet", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(RECOVERY_CODE_COUNT);
    expect(new Set(codes.map((c) => c.normalized)).size).toBe(RECOVERY_CODE_COUNT);
    for (const c of codes) {
      expect(c.display).toMatch(
        /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{5}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{5}$/,
      );
      expect(c.normalized).toBe(c.display.replace("-", ""));
    }
  });

  it("normalizes user input (case, separators, Persian digits)", () => {
    expect(normalizeRecoveryCode(" abcd-eFGHJ 2345 ")).toBe("ABCDEFGHJ2345");
    expect(normalizeRecoveryCode("abcd‌eFGHJ۲۳۴۵")).toBe("ABCDEFGHJ2345");
    expect(normalizeRecoveryCode("***")).toBe("");
  });
});
