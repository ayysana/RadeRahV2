import { Injectable, Logger, type CanActivate, type ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Response } from "express";
import {
  ApiErrorCode,
  hasPermission,
  isStaffRole,
  type Permission,
  type Role,
  type SessionKind,
} from "@raderah/shared";
import { ApiError } from "../common/errors.js";
import { safeEqual, sha256 } from "../common/crypto.js";
import {
  CSRF_COOKIE,
  CSRF_HEADER,
  HOST_CSRF_COOKIE,
  ORIGIN_EXEMPT_PREFIXES,
} from "./auth.constants.js";
import { type PrincipalUser, type RequestWithAuth } from "./principal.js";
import { SessionService, sessionTokenFrom } from "./session.service.js";
import { AppConfigService } from "../config/index.js";

/**
 * Origin validation for every state-changing request: browsers always send `Origin` with POST/PUT/
 * PATCH/DELETE, so a missing/foreign Origin is rejected before any handler runs (login CSRF and
 * cross-site posts never reach the application). Server-to-server callbacks are exempt by path.
 */
@Injectable()
export class OriginGuard implements CanActivate {
  constructor(private readonly config: AppConfigService) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<RequestWithAuth>();
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return true;
    const path = (req.originalUrl ?? req.url ?? "").split("?")[0];
    if (ORIGIN_EXEMPT_PREFIXES.some((p) => path.startsWith(p))) return true;
    const origin =
      (req.headers.origin as string | undefined) ?? refererOrigin(req.headers.referer as string | undefined);
    if (!origin || !this.config.corsOrigins.includes(origin)) {
      throw new ApiError(
        ApiErrorCode.CSRF_INVALID,
        "درخواست از منبع نامعتبر است؛ صفحه را دوباره بارگذاری کن.",
      );
    }
    return true;
  }
}

const refererOrigin = (referer?: string): string | undefined => {
  if (!referer) return undefined;
  try {
    return new URL(referer).origin;
  } catch {
    return undefined;
  }
};

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Global authentication/authorization guard. Every route is protected unless marked @Public.
 * Order of checks: session → user status → session kind ↔ role → CSRF (state-changing) →
 * @Kinds → @Roles → @RequirePermission. All decisions are made server-side from the database row.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>("auth:public", [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    const req = ctx.switchToHttp().getRequest<RequestWithAuth>();
    const res = ctx.switchToHttp().getResponse<Response>();
    if (isPublic) {
      // a route cannot be public and restricted at the same time: fail closed on the misconfiguration
      const declared = [
        ...["auth:permissions", "auth:roles", "auth:kinds"].map((k) =>
          this.reflector.getAllAndOverride<unknown[]>(k, [ctx.getHandler(), ctx.getClass()]),
        ),
      ].filter(Boolean);
      if (declared.length) {
        new Logger("AuthGuard").error(
          `${req.method} ${req.url.split("?")[0]}: @Public() combined with a restriction — denied`,
        );
        throw new ApiError(ApiErrorCode.FORBIDDEN, "این مسیر به‌درستی پیکربندی نشده است.");
      }
    }
    const token = sessionTokenFrom(req);
    const resolved = await this.sessions.resolve(token);
    if (resolved) {
      req.sessionToken = token;
      const principal: PrincipalUser = {
        sessionId: resolved.session.id,
        userId: resolved.user.id,
        kind: resolved.session.kind,
        role: resolved.user.role as Role,
        status: resolved.user.status,
        fullName: resolved.user.fullName,
        mfaEnabled: resolved.user.mfaEnabled,
      };
      req.auth = principal;
      req.user = resolved.user;
    }
    if (isPublic) return true;

    if (!resolved || !req.auth) throw new ApiError(ApiErrorCode.UNAUTHENTICATED, "برای ادامه وارد حساب شو.");

    // suspended accounts lose access immediately; the session is revoked
    if (req.auth.status !== "ACTIVE") {
      await this.sessions.revoke(req.auth.sessionId, "suspended");
      this.sessions.clearCookies(res);
      throw new ApiError(ApiErrorCode.FORBIDDEN, "این حساب مسدود شده است.", { status: 403 });
    }

    // a staff session must belong to a staff user that completed MFA enrollment
    if (req.auth.kind === "STAFF" && (!isStaffRole(req.auth.role) || !req.auth.mfaEnabled)) {
      await this.sessions.revoke(req.auth.sessionId, "mfa");
      this.sessions.clearCookies(res);
      throw new ApiError(
        ApiErrorCode.MFA_ENROLLMENT_REQUIRED,
        "دسترسی کارمندی بدون احراز هویت دو مرحله‌ای ممکن نیست.",
        { status: 401 },
      );
    }
    if (req.auth.kind === "STUDENT" && isStaffRole(req.auth.role)) {
      await this.sessions.revoke(req.auth.sessionId, "role");
      throw new ApiError(ApiErrorCode.UNAUTHENTICATED, "برای ادامه وارد حساب شو.");
    }

    // CSRF: state-changing requests must present the session-bound token (header == readable cookie == session hash)
    if (!SAFE_METHODS.has(req.method)) {
      const header = req.headers[CSRF_HEADER];
      const cookie = req.cookies?.[HOST_CSRF_COOKIE] ?? req.cookies?.[CSRF_COOKIE];
      const headerValue = Array.isArray(header) ? header[0] : header;
      if (
        !headerValue ||
        !cookie ||
        !safeEqual(headerValue, cookie) ||
        !safeEqual(sha256(headerValue), resolved.session.csrfHash)
      ) {
        throw new ApiError(
          ApiErrorCode.CSRF_INVALID,
          "توکن امنیتی صفحه نامعتبر است؛ صفحه را دوباره بارگذاری کن.",
        );
      }
    }

    const kinds = this.reflector.getAllAndOverride<SessionKind[]>("auth:kinds", [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (kinds && !kinds.includes(req.auth.kind)) {
      throw new ApiError(ApiErrorCode.FORBIDDEN, "این بخش برای نوع حساب تو مجاز نیست.");
    }
    const roles = this.reflector.getAllAndOverride<Role[]>("auth:roles", [ctx.getHandler(), ctx.getClass()]);
    if (roles && !roles.includes(req.auth.role))
      throw new ApiError(ApiErrorCode.FORBIDDEN, "این عملیات فقط برای نقش‌های خاص مجاز است.");
    const permissions = this.reflector.getAllAndOverride<Permission[]>("auth:permissions", [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (permissions && !permissions.some((p) => hasPermission(req.auth!.role, p))) {
      throw new ApiError(ApiErrorCode.FORBIDDEN, "دسترسی انجام این عملیات نداری.");
    }
    return true;
  }
}
