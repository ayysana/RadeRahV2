import { Body, Controller, Get, HttpCode, Patch } from "@nestjs/common";
import { settingUpdateSchema, type SettingItemDto, type SettingUpdateInput } from "@raderah/shared";
import {
  AuthRequest,
  CurrentUser,
  Public,
  RequirePermission,
  requestInfo,
  type PrincipalUser,
  type RequestWithAuth,
} from "../auth/principal.js";
import { AuditAction, AuditService } from "../audit/index.js";
import { invalid, ok, zodPipe } from "../common/index.js";
import { SETTING_DEFS, type SettingDef, type SettingDefKey } from "./setting-keys.js";
import { SettingsService } from "./settings.service.js";

/** Typed system settings (the only "config table"; every key is registered in setting-keys.ts). */
@Controller()
export class SettingsController {
  constructor(
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  /** values every visitor may read (site name, tagline, payment limits…) */
  @Public()
  @Get("settings")
  async publicValues() {
    return ok(await this.settings.publicValues());
  }

  /** every registered key with its current value (defaults for keys never written) */
  @Get("admin/settings")
  @RequirePermission("settings.read")
  async all() {
    const rows = await this.settings.all();
    const byKey = new Map(rows.map((r) => [r.key, r.value]));
    return ok(
      Object.values(SETTING_DEFS).map((def) => ({
        key: def.key,
        group: def.group,
        label: def.label,
        isPublic: def.isPublic,
        value: byKey.has(def.key) ? byKey.get(def.key) : def.defaultValue,
        kind: kindOf(def),
      })) satisfies SettingItemDto[],
    );
  }

  @HttpCode(200)
  @Patch("admin/settings")
  @RequirePermission("settings.manage")
  async set(
    @Body(zodPipe(settingUpdateSchema)) body: SettingUpdateInput,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    const entry = Object.entries(SETTING_DEFS).find(([, def]) => def.key === body.key) as
      [SettingDefKey, SettingDef] | undefined;
    if (!entry) throw invalid("این تنظیم ثبت نشده است.", { details: { key: "unknown" } });
    const [name, def] = entry;
    const value = await this.settings.set(name, body.value, actor.userId);
    this.audit.log({
      action: AuditAction.SETTINGS_UPDATED,
      actorId: actor.userId,
      actorName: actor.fullName,
      entityType: "setting",
      entityId: def.key,
      metadata: { value },
      req: requestInfo(req),
    });
    return ok({ key: def.key, value });
  }
}

const kindOf = (def: SettingDef): SettingItemDto["kind"] => {
  const name = def.schema.constructor.name.toLowerCase();
  if (name.includes("number")) return "number";
  if (name.includes("boolean")) return "boolean";
  return "string";
};
