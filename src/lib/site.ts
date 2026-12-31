/**
 * Public site settings (GET /settings — values flagged isPublic on the server: site name, tagline,
 * contact e-mail/phone, eNAMAD link). Loaded once per page load and shared by every consumer
 * (footer, contact page); when the API is unreachable the platform's documented defaults are used,
 * so the page never shows an empty contact box.
 */
import { useEffect, useState } from "react";
import { api } from "./api";

export interface SiteSettings {
  name: string;
  tagline: string;
  contactEmail: string;
  contactPhone: string;
  /** https link of the eNAMAD seal, or null until the operator configures one */
  enamadUrl: string | null;
}

/** the documented defaults — also what the API's setting registry starts from */
export const DEFAULT_SITE_SETTINGS: SiteSettings = {
  name: "رَدِ راه",
  tagline: "مسیرت رو پیدا کن",
  contactEmail: "support@raderah.ir",
  contactPhone: "۰۲۱-۹۱۰۸۸۴۵۰",
  enamadUrl: null,
};

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const https = (v: unknown): string | null => (/^https:\/\/\S+$/i.test(str(v)) ? str(v) : null);
const email = (v: unknown): string => (/^\S+@\S+\.\S+$/.test(str(v)) ? str(v) : "");

/** pure mapping (unit-tested): unknown → the settings the UI may use, defaults for anything malformed */
export const parseSiteSettings = (raw: unknown): SiteSettings => {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_SITE_SETTINGS;
  return {
    name: str(r["site.name"]) || d.name,
    tagline: str(r["site.tagline"]) || d.tagline,
    contactEmail: email(r["site.contactEmail"]) || d.contactEmail,
    contactPhone: str(r["site.contactPhone"]) || d.contactPhone,
    enamadUrl: https(r["site.enamadUrl"]),
  };
};

let inflight: Promise<SiteSettings> | null = null;

/** one request per page load; a failed request resolves with the defaults (and is retried on the next call) */
export const loadSiteSettings = (): Promise<SiteSettings> =>
  (inflight ??= api<Record<string, unknown>>("settings")
    .then(parseSiteSettings)
    .catch(() => {
      inflight = null; // offline → defaults now, a later consumer may try again
      return parseSiteSettings(null);
    }));

export function useSiteSettings(): SiteSettings {
  const [settings, setSettings] = useState<SiteSettings>(DEFAULT_SITE_SETTINGS);
  useEffect(() => {
    let alive = true;
    void loadSiteSettings().then((s) => {
      if (alive) setSettings(s);
    });
    return () => {
      alive = false;
    };
  }, []);
  return settings;
}

/** `mailto:` link for an address; empty string for anything that is not an e-mail */
export const mailto = (address: string): string => (/^\S+@\S+\.\S+$/.test(address) ? `mailto:${address}` : "");
