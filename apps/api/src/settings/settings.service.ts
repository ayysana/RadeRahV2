import { Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client.js";
import { invalid } from "../common/index.js";
import { PrismaService } from "../prisma/index.js";
import { SETTING_DEFS, type SettingDefKey, type SettingValue } from "./setting-keys.js";

const CACHE_TTL_MS = 30_000;

/** Prisma accepts JSON input only as its own InputJsonValue union (null must be the JsonNull class). */
const jsonInput = (v: unknown): Prisma.InputJsonValue => v as Prisma.InputJsonValue;

/**
 * Typed access to `system_settings`. Values are validated against their registered schema on
 * write and re-validated on read; unknown keys are rejected (no free-form settings).
 */
@Injectable()
export class SettingsService implements OnModuleInit, OnModuleDestroy {
  private cache = new Map<string, { at: number; value: unknown }>();

  constructor(private readonly prisma: PrismaService) {}

  onModuleDestroy(): void {
    this.cache.clear();
  }

  /** New keys registered in later versions appear without a re-seed (idempotent, boot-time). */
  async onModuleInit(): Promise<void> {
    await this.ensureDefaults();
  }

  /** Drops every cached value (tests, or after a direct database fix). */
  invalidateAll(): void {
    this.cache.clear();
  }

  async get<K extends SettingDefKey>(name: K): Promise<SettingValue<K>> {
    const def = SETTING_DEFS[name];
    const hit = this.cache.get(def.key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value as SettingValue<K>;
    const row = await this.prisma.systemSetting.findUnique({ where: { key: def.key } });
    const parsed = def.schema.safeParse(row?.value ?? def.defaultValue);
    const value = parsed.success ? parsed.data : def.defaultValue;
    this.cache.set(def.key, { at: Date.now(), value });
    return value as SettingValue<K>;
  }

  async set<K extends SettingDefKey>(
    name: K,
    value: unknown,
    updatedBy?: string | null,
  ): Promise<SettingValue<K>> {
    const def = SETTING_DEFS[name];
    const parsed = def.schema.safeParse(value);
    if (!parsed.success) {
      throw invalid("مقدار تنظیم نامعتبر است.", {
        [def.key]: parsed.error.issues[0]?.message ?? "invalid",
      });
    }
    // cross-field rules: each valid on its own, invalid as a pair (every top-up would otherwise be
    // rejected with a confusing "between 50000 and 10000 toman" message, or accepted never)
    await this.assertCrossFieldRules(name, parsed.data as number);
    await this.prisma.systemSetting.upsert({
      where: { key: def.key },
      create: {
        key: def.key,
        value: jsonInput(parsed.data),
        label: def.label,
        group: def.group,
        isPublic: def.isPublic,
        updatedBy: updatedBy ?? undefined,
      },
      update: { value: jsonInput(parsed.data), updatedBy: updatedBy ?? undefined },
    });
    this.cache.delete(def.key);
    return parsed.data as SettingValue<K>;
  }

  /** min-topup must never exceed max-topup — checked against the CURRENT value of the other side. */
  private async assertCrossFieldRules(name: SettingDefKey, value: number): Promise<void> {
    if (name !== "PAYMENT_MIN_TOPUP_TOMAN" && name !== "PAYMENT_MAX_TOPUP_TOMAN") return;
    const min = name === "PAYMENT_MIN_TOPUP_TOMAN" ? value : await this.get("PAYMENT_MIN_TOPUP_TOMAN");
    const max = name === "PAYMENT_MAX_TOPUP_TOMAN" ? value : await this.get("PAYMENT_MAX_TOPUP_TOMAN");
    if (min > max) {
      throw invalid("حداقل شارژ نمی‌تواند از حداکثر بیشتر باشد.", {
        "payment.minTopupToman": `حداقل (${min}) نباید از حداکثر (${max}) بیشتر شود`,
      });
    }
  }

  /** All settings (admin view). */
  async all(): Promise<
    {
      key: string;
      group: string;
      label: string;
      isPublic: boolean;
      value: Prisma.JsonValue;
      updatedAt: Date;
    }[]
  > {
    const rows = await this.prisma.systemSetting.findMany({ orderBy: [{ group: "asc" }, { key: "asc" }] });
    return rows.map((r) => ({
      key: r.key,
      group: r.group,
      label: r.label,
      isPublic: r.isPublic,
      value: r.value,
      updatedAt: r.updatedAt,
    }));
  }

  /** Public (non-authenticated) settings only — keys must be flagged isPublic in the registry. */
  async publicValues(): Promise<Record<string, unknown>> {
    const rows = await this.prisma.systemSetting.findMany({ where: { isPublic: true } });
    const stored = new Map(rows.map((r) => [r.key, r.value]));
    // registered public keys only; a key whose row is missing (fresh database before the seed)
    // answers with its registered default instead of disappearing
    const out: Record<string, unknown> = {};
    for (const def of Object.values(SETTING_DEFS)) {
      if (def.isPublic) out[def.key] = stored.has(def.key) ? stored.get(def.key) : def.defaultValue;
    }
    return out;
  }

  /** Ensure every registered key exists (used by migrations/seed; idempotent). */
  async ensureDefaults(updatedBy?: string): Promise<number> {
    let created = 0;
    for (const def of Object.values(SETTING_DEFS)) {
      const exists = await this.prisma.systemSetting.findUnique({ where: { key: def.key } });
      if (!exists) {
        await this.prisma.systemSetting.create({
          data: {
            key: def.key,
            value: jsonInput(def.defaultValue),
            label: def.label,
            group: def.group,
            isPublic: def.isPublic,
            updatedBy: updatedBy ?? undefined,
          },
        });
        created += 1;
      }
    }
    this.cache.clear();
    return created;
  }
}
