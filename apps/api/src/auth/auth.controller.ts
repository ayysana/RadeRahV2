import { Body, Controller, HttpCode, Delete, Get, Inject, Param, Patch, Post, Res } from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import {
  completeProfileSchema,
  otpRequestSchema,
  otpVerifySchema,
  profileUpdateSchema,
  type OtpRequestInput,
  type OtpVerifyInput,
  type ProfileUpdateInput,
} from "@raderah/shared";
import { AuditAction, AuditService } from "../audit/index.js";
import { invalid, notFound, ok, zodPipe } from "../common/index.js";
import { PrismaService } from "../prisma/index.js";
import { isPlaceholderName, UsersService } from "../users/users.service.js";
import type { Session } from "../generated/prisma/client.js";
import {
  AuthRequest,
  CurrentUser,
  Public,
  requestInfo,
  type PrincipalUser,
  type RequestWithAuth,
} from "./principal.js";
import { OtpService } from "./otp.service.js";
import { SessionService } from "./session.service.js";

const idParamsSchema = z.object({ id: z.string().min(1).max(26) });

/** Human-readable device label from a user-agent string (shown in "active sessions"). */
export const deviceLabel = (ua: string | null | undefined): string => {
  if (!ua) return "دستگاه ناشناخته";
  const os = /Android/i.test(ua)
    ? "اندروید"
    : /iPhone|iPad|iPod/i.test(ua)
      ? "آیفون/آیپد"
      : /Windows/i.test(ua)
        ? "ویندوز"
        : /Mac OS/i.test(ua)
          ? "مک"
          : /Linux/i.test(ua)
            ? "لینوکس"
            : "";
  const browser = /Edg\//i.test(ua)
    ? "Edge"
    : /Firefox/i.test(ua)
      ? "Firefox"
      : /Chrome/i.test(ua)
        ? "Chrome"
        : /Safari/i.test(ua)
          ? "Safari"
          : "";
  return [os, browser].filter(Boolean).join(" · ") || "دستگاه ناشناخته";
};

/**
 * Student authentication (phone OTP) + the self-service routes available to every signed-in user.
 * Cookies are HttpOnly/Secure/SameSite; JavaScript only ever sees the CSRF double-submit cookie.
 */
@Controller("auth")
export class AuthController {
  constructor(
    private readonly otp: OtpService,
    private readonly sessions: SessionService,
    private readonly users: UsersService,
    private readonly audit: AuditService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  @Public()
  @HttpCode(200)
  @Post("otp/request")
  async requestOtp(
    @Body(zodPipe(otpRequestSchema)) body: OtpRequestInput,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.otp.request(body.phone, requestInfo(req)));
  }

  @Public()
  @HttpCode(200)
  @Post("otp/verify")
  async verifyOtp(
    @Body(zodPipe(otpVerifySchema)) body: OtpVerifyInput,
    @AuthRequest() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
  ) {
    const info = requestInfo(req);
    const user = await this.otp.verify(body.phone, body.code, info);
    const issued = await this.sessions.create(user, "STUDENT", info);
    this.sessions.setCookies(res, issued);
    this.audit.log({
      action: AuditAction.AUTH_STUDENT_LOGIN,
      actorId: user.id,
      actorName: user.fullName,
      entityType: "user",
      entityId: user.id,
      req: info,
    });
    return ok({
      user: this.users.toPrincipal(issued.user, "STUDENT"),
      needsProfile: isPlaceholderName(issued.user.fullName),
    });
  }

  @Get("me")
  me(@CurrentUser() principal: PrincipalUser, @AuthRequest() req: RequestWithAuth) {
    const user = req.user!;
    return ok({
      user: this.users.toPrincipal(user, principal.kind),
      needsProfile: isPlaceholderName(user.fullName),
    });
  }

  @HttpCode(200)
  @Post("logout")
  async logout(
    @CurrentUser() principal: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.sessions.revoke(principal.sessionId, "logout");
    this.sessions.clearCookies(res);
    this.audit.log({
      action: AuditAction.AUTH_LOGOUT,
      actorId: principal.userId,
      actorName: principal.fullName,
      entityType: "session",
      entityId: principal.sessionId,
      req: requestInfo(req),
    });
    return ok({ loggedOut: true });
  }

  @Get("sessions")
  async listSessions(@CurrentUser() principal: PrincipalUser) {
    const rows = await this.sessions.listActive(principal.userId);
    return ok({
      items: rows.map((s) => this.toSessionDto(s, principal.sessionId)),
    });
  }

  @Delete("sessions/:id")
  async revokeSession(
    @CurrentUser() principal: PrincipalUser,
    @Param(zodPipe(idParamsSchema)) params: { id: string },
    @AuthRequest() req: RequestWithAuth,
  ) {
    if (params.id === principal.sessionId) throw invalid("برای پایان این نشست از «خروج» استفاده کن.");
    const r = await this.prisma.session.updateMany({
      where: { id: params.id, userId: principal.userId, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: "user" },
    });
    if (r.count === 0) throw notFound("نشست");
    this.audit.log({
      action: AuditAction.AUTH_SESSION_REVOKED,
      actorId: principal.userId,
      actorName: principal.fullName,
      entityType: "session",
      entityId: params.id,
      req: requestInfo(req),
    });
    return ok({ revoked: true });
  }

  @HttpCode(200)
  @Post("profile/complete")
  async completeProfile(
    @Body(zodPipe(completeProfileSchema)) body: { fullName: string },
    @CurrentUser() principal: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    const user = await this.users.completeProfile(principal.userId, body.fullName, requestInfo(req));
    return ok({
      user: this.users.toPrincipal(user, principal.kind),
      needsProfile: isPlaceholderName(user.fullName),
    });
  }

  @Patch("profile")
  async updateProfile(
    @Body(zodPipe(profileUpdateSchema)) body: ProfileUpdateInput,
    @CurrentUser() principal: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    const user = await this.users.updateProfile(principal.userId, body, requestInfo(req));
    return ok({ user: this.users.toPrincipal(user, principal.kind) });
  }

  private toSessionDto(s: Session, currentSessionId: string) {
    return {
      id: s.id,
      isCurrent: s.id === currentSessionId,
      kind: s.kind,
      ip: s.ip,
      userAgent: s.userAgent,
      device: deviceLabel(s.userAgent),
      createdAt: s.createdAt.toISOString(),
      lastSeenAt: s.lastSeenAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
    };
  }
}
