import { describe, expect, it } from "vitest";
import { roomitHostAllowed } from "@raderah/shared";
import { DEFAULT_SITE_SETTINGS, mailto, parseSiteSettings } from "./site";

describe("public site settings → contact e-mail (content update 2026-12-31)", () => {
  it("the documented default is the support address", () => {
    expect(DEFAULT_SITE_SETTINGS.contactEmail).toBe("support@raderah.ir");
  });

  it("reads the values the public /settings endpoint publishes", () => {
    expect(
      parseSiteSettings({
        "site.name": "رَدِ راه",
        "site.tagline": "مسیرت رو پیدا کن",
        "site.contactEmail": "support@raderah.ir",
        "site.contactPhone": "۰۲۱-۹۱۰۸۸۴۵۰",
        "site.enamadUrl": "https://trustseal.enamad.ir/?id=1",
        "payment.minTopupToman": 10_000,
      }),
    ).toEqual({
      name: "رَدِ راه",
      tagline: "مسیرت رو پیدا کن",
      contactEmail: "support@raderah.ir",
      contactPhone: "۰۲۱-۹۱۰۸۸۴۵۰",
      enamadUrl: "https://trustseal.enamad.ir/?id=1",
    });
  });

  it("falls back to the defaults for a missing, malformed or hostile payload", () => {
    expect(parseSiteSettings(null)).toEqual(DEFAULT_SITE_SETTINGS);
    expect(parseSiteSettings(undefined)).toEqual(DEFAULT_SITE_SETTINGS);
    expect(parseSiteSettings("nope")).toEqual(DEFAULT_SITE_SETTINGS);
    expect(parseSiteSettings({ "site.contactEmail": "not-an-email" }).contactEmail).toBe("support@raderah.ir");
    expect(parseSiteSettings({ "site.contactEmail": "  " }).contactEmail).toBe("support@raderah.ir");
    // the seal link must be https — a javascript: or http: URL never reaches an href
    expect(parseSiteSettings({ "site.enamadUrl": "javascript:alert(1)" }).enamadUrl).toBeNull();
    expect(parseSiteSettings({ "site.enamadUrl": "http://trustseal.enamad.ir/?id=1" }).enamadUrl).toBeNull();
    expect(parseSiteSettings({ "site.name": 42 }).name).toBe("رَدِ راه");
  });

  it("mailto() only wraps real e-mail addresses", () => {
    expect(mailto("support@raderah.ir")).toBe("mailto:support@raderah.ir");
    expect(mailto("javascript:alert(1)")).toBe("");
    expect(mailto("")).toBe("");
  });
});

describe("Roomit host allow-list (shared contract)", () => {
  it("empty allow-list accepts any absolute http(s) link and nothing else", () => {
    expect(roomitHostAllowed("https://roomit.ir/j/1", "")).toBe(true);
    expect(roomitHostAllowed("http://localhost:5173/j/1", "")).toBe(true);
    expect(roomitHostAllowed("javascript:fetch('/x')", "")).toBe(false);
    expect(roomitHostAllowed("//evil.example/x", "")).toBe(false);
    expect(roomitHostAllowed("not a url", "")).toBe(false);
  });

  it("with hosts configured: exact host or a subdomain only; look-alikes are refused", () => {
    const allowed = "roomit.ir, Conference.example";
    expect(roomitHostAllowed("https://roomit.ir/j/1", allowed)).toBe(true);
    expect(roomitHostAllowed("https://APP.roomit.ir/j/1", allowed)).toBe(true);
    expect(roomitHostAllowed("https://conference.example/r/1", allowed)).toBe(true);
    expect(roomitHostAllowed("https://evilroomit.ir/j/1", allowed)).toBe(false);
    expect(roomitHostAllowed("https://roomit.ir.evil.example/j/1", allowed)).toBe(false);
    expect(roomitHostAllowed("https://evil.example/?roomit.ir", allowed)).toBe(false);
  });
});
