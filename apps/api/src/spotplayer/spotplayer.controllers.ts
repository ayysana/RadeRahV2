import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { ApiErrorCode, spotLicenceQuerySchema, spotLicenceReasonSchema, type SpotLicenceQuery, type SpotLicenceReasonInput } from "@raderah/shared";
import {
  AuthRequest,
  CurrentUser,
  Public,
  RequirePermission,
  requestInfo,
  type PrincipalUser,
  type RequestWithAuth,
} from "../auth/principal.js";
import { ApiError, ok, zodPipe } from "../common/index.js";
import { AppConfigService } from "../config/index.js";
import { RateLimitService } from "../ratelimit/index.js";
import { LicencesService } from "./licences.service.js";
import { SPOT_COOKIE_NAME, SpotPlayerService } from "./spotplayer.service.js";

const idParamsSchema = z.object({ id: z.string().trim().min(1).max(26) });
/** cookie values are lowercase hex; anything else is dropped instead of being forwarded */
const COOKIE_RE = /^[a-f0-9]{16,80}$/;

/**
 * Web player cookie sync (https://spotplayer.ir/help/api → "web player"): the SpotPlayer player script
 * on our pages asks this route to refresh its session cookie. Every call triggers an outbound request
 * to app.spotplayer.ir, so the route is rate limited per IP even though it is public.
 */
@Public()
@Controller("spotx")
export class SpotxController {
  constructor(
    private readonly spot: SpotPlayerService,
    private readonly rateLimit: RateLimitService,
    @Inject(AppConfigService) private readonly config: Pick<AppConfigService, "env">,
  ) {}

  @Get()
  async sync(@Req() req: RequestWithAuth, @Res() res: Response, @Query("f") force?: string) {
    const env = this.config.env;
    const limit = await this.rateLimit.consume(`spotx:ip:${requestInfo(req).ip ?? "unknown"}`, env.SPOTX_MAX_PER_IP_PER_MINUTE, 60);
    if (!limit.allowed) {
      throw new ApiError(ApiErrorCode.RATE_LIMITED, "درخواست‌های زیادی برای پخش‌کننده ارسال شد؛ کمی صبر کن.", {
        details: { retryAfterSeconds: limit.retryAfterSeconds },
      });
    }
    const raw = (req.cookies as Record<string, string> | undefined)?.[SPOT_COOKIE_NAME] ?? "";
    if (raw && !COOKIE_RE.test(raw)) {
      res.clearCookie(SPOT_COOKIE_NAME, { path: "/" });
      throw new ApiError(ApiErrorCode.VALIDATION_FAILED, "وضعیت پخش‌کننده نامعتبر است؛ صفحه را دوباره بارگذار کن.");
    }
    // SpotPlayer's cookie embeds its expiry (hex ms) at characters 24…36; `f` forces a refresh
    const stillValid = raw.length >= 36 && Date.now() < parseInt(raw.slice(24, 36), 16);
    if (!force && stillValid) {
      res.status(204).end();
      return;
    }
    const fresh = await this.spot.syncCookie(raw);
    if (!fresh) {
      throw new ApiError(
        ApiErrorCode.SERVICE_UNAVAILABLE,
        "ارتباط با سرویس پخش ویدئو برقرار نشد؛ اینترنتت را بررسی کن و دوباره تلاش کن.",
      );
    }
    res.cookie(SPOT_COOKIE_NAME, fresh, {
      // the player script must read it: never HttpOnly; Secure everywhere but local development
      maxAge: 400 * 86_400_000, // SpotPlayer's documented cookie lifetime
      secure: env.NODE_ENV === "production",
      httpOnly: false,
      sameSite: "lax",
      path: "/",
      domain: env.COOKIE_DOMAIN || undefined,
    });
    res.status(204).end();
  }
}

/** Staff administration of SpotPlayer licences (the licence key is never listed here). */
@Controller("admin/spot-licences")
export class LicencesAdminController {
  constructor(private readonly licences: LicencesService) {}

  @Get()
  @RequirePermission("licenses.manage")
  async list(@Query(zodPipe(spotLicenceQuerySchema)) query: SpotLicenceQuery) {
    const { items, meta } = await this.licences.list(query);
    return ok(items, meta);
  }

  @HttpCode(200)
  @Post(":id/revoke")
  @RequirePermission("licenses.manage")
  async revoke(
    @Param(zodPipe(idParamsSchema)) params: { id: string },
    @Body(zodPipe(spotLicenceReasonSchema)) body: SpotLicenceReasonInput,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    const row = await this.licences.revoke(params.id, actor, requestInfo(req), body.reason ?? "staff");
    return ok({ id: row.id, status: row.status, lastError: row.lastError });
  }

  @HttpCode(200)
  @Post(":id/restore")
  @RequirePermission("licenses.manage")
  async restore(@Param(zodPipe(idParamsSchema)) params: { id: string }, @CurrentUser() actor: PrincipalUser, @AuthRequest() req: RequestWithAuth) {
    const row = await this.licences.restore(params.id, actor, requestInfo(req));
    return ok({ id: row.id, status: row.status, lastError: row.lastError });
  }

  @HttpCode(200)
  @Post(":id/retry")
  @RequirePermission("licenses.manage")
  async retry(@Param(zodPipe(idParamsSchema)) params: { id: string }, @CurrentUser() actor: PrincipalUser, @AuthRequest() req: RequestWithAuth) {
    const row = await this.licences.retry(params.id, actor, requestInfo(req));
    return ok({ id: row.id, status: row.status, lastError: row.lastError });
  }
}
