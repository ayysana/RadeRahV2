/**
 * Registry of system settings: every key has a validator and an owner group. Values are stored as
 * JSON in `system_settings`. Keys marked `isPublic` are readable without authentication.
 * Later phases register their keys here (payments, SpotPlayer, notifications, …).
 */
import { z } from "zod";

export interface SettingDef<T = unknown> {
  key: string;
  group: string;
  label: string;
  schema: z.ZodType<T>;
  isPublic: boolean;
  /** default used by the seed and when a key is missing */
  defaultValue: T;
}

const S = z.string().trim().min(1).max(200);

export const SETTING_DEFS = {
  SITE_NAME: {
    key: "site.name",
    group: "site",
    label: "نام سایت",
    schema: S,
    isPublic: true,
    defaultValue: "رَدِ راه",
  },
  /** The eNAMAD (اینماد) trust seal is required by the payment gateways before online payments
   *  are switched on; empty until the shop registration is approved — an unconfigured seal is
   *  never rendered (a fake seal would be worse than none). */
  SITE_ENAMAD_URL: {
    key: "site.enamadUrl",
    group: "site",
    label: "پیوند نشان اینماد (خالی = بدون نشان)",
    schema: z
      .string()
      .trim()
      .max(200)
      .refine((v) => !v || /^https:\/\/\S+$/i.test(v), "پیوند باید https باشد یا خالی"),
    isPublic: true,
    defaultValue: "",
  },
  SITE_TAGLINE: {
    key: "site.tagline",
    group: "site",
    label: "شعار سایت",
    schema: S,
    isPublic: true,
    defaultValue: "مسیرت رو پیدا کن",
  },
  SITE_CONTACT_EMAIL: {
    key: "site.contactEmail",
    group: "site",
    label: "ایمیل تماس",
    schema: z.string().trim().email().max(200),
    isPublic: true,
    // the support address (content update 2026-12-31); the migration replaces the old untouched default
    defaultValue: "support@raderah.ir",
  },
  SITE_CONTACT_PHONE: {
    key: "site.contactPhone",
    group: "site",
    label: "تلفن تماس",
    schema: z.string().trim().min(5).max(30),
    isPublic: true,
    defaultValue: "۰۲۱-۹۱۰۸۸۴۵۰",
  },
  /* ───────── billing — Phase 5 ───────── */
  WALLET_WELCOME_BONUS_TOMAN: {
    key: "wallet.welcomeBonusToman",
    group: "billing",
    label: "هدیهٔ خوش‌آمدگویی (تومان) — ۰ یعنی بدون هدیه",
    schema: z.number().int().min(0).max(100_000_000),
    isPublic: true,
    defaultValue: 50_000,
  },
  PAYMENT_MIN_TOPUP_TOMAN: {
    key: "payment.minTopupToman",
    group: "billing",
    label: "حداقل شارژ کیف پول (تومان)",
    schema: z.number().int().min(1_000).max(50_000_000),
    isPublic: true,
    defaultValue: 10_000,
  },
  PAYMENT_MAX_TOPUP_TOMAN: {
    key: "payment.maxTopupToman",
    group: "billing",
    label: "حداکثر شارژ کیف پول (تومان)",
    schema: z.number().int().min(10_000).max(50_000_000), // the gateways' ceiling is 500 000 000 rial
    isPublic: true,
    defaultValue: 50_000_000,
  },
} as const satisfies Record<string, SettingDef>;

export type SettingDefKey = keyof typeof SETTING_DEFS;
export type SettingValue<K extends SettingDefKey> = z.infer<(typeof SETTING_DEFS)[K]["schema"]>;

export const findDef = (key: string): SettingDef | undefined =>
  Object.values(SETTING_DEFS).find((d) => d.key === key);
