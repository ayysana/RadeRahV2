/** Audit metadata is masked and secret-free at every depth (names, e-mails, phones, tokens). */
import { describe, expect, it } from "@jest/globals";
import { sanitizeMetadata } from "./audit.service.js";

describe("sanitizeMetadata", () => {
  it("masks personal data and drops secret-looking keys recursively", () => {
    const out = sanitizeMetadata({
      reason: "password",
      phone: "09120000001",
      nested: {
        email: "someone@example.com",
        apiKey: "abc123",
        list: [{ note: "call +989120000002", token: "t" }, "ok"],
      },
    }) as Record<string, unknown>;
    expect(out).toEqual({
      reason: "password",
      phone: "0912***0001",
      nested: { email: "s***@example.com", list: [{ note: "call 0912***0002" }, "ok"] },
    });
  });

  it("keeps primitives, dates and arrays, bounds depth, and returns undefined for nothing", () => {
    expect(sanitizeMetadata(undefined)).toBeUndefined();
    expect(sanitizeMetadata({ a: 1, b: true, c: null, d: new Date("2026-01-01T00:00:00Z") })).toEqual({
      a: 1,
      b: true,
      c: null,
      d: "2026-01-01T00:00:00.000Z",
    });
    let deep: Record<string, unknown> = { x: "y" };
    for (let i = 0; i < 6; i++) deep = { inner: deep };
    expect(JSON.stringify(sanitizeMetadata(deep))).toContain("[deep]");
  });
});
