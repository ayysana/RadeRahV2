import { Body, Controller, HttpCode, Get, Post, Res } from "@nestjs/common";
import type { Response } from "express";
import {
  acceptInvitationSchema,
  ApiErrorCode,
  mfaTicketSchema,
  passwordChangeSchema,
  recoveryCodeSchema,
  staffLoginSchema,
  totpCodeSchema,
  type MfaTicketInput,
} from "@raderah/shared";
import { ApiError, conflict, ok, zodPipe } from "../common/index.js";
import { UsersService } from "../users/users.service.js";
import {
  AuthRequest,
  CurrentUser,
  Kinds,
  Public,
  requestInfo,
  type PrincipalUser,
  type RequestWithAuth,
} from "./principal.js";
import { MfaService } from "./mfa.service.js";
import { SessionService, type IssuedSession } from "./session.service.js";
import { StaffAuthService } from "./staff-auth.service.js";
import { StaffInvitationService } from "./invitations.service.js";

const CHALLENGE_GONE_MESSAGE = "این درخواست منقضی شده است؛ دوباره وارد شو.";

/**
 * Staff authentication: password → MFA challenge ticket → TOTP (or recovery code) → session.
 * Also the invitation acceptance + first-time enrollment flow. No route here ever returns a
 * session without a verified second factor.
 */
@Controller("staff/auth")
export class StaffAuthController {
  constructor(
    private readonly staffAuth: StaffAuthService,
    private readonly invitations: StaffInvitationService,
    private readonly mfa: MfaService,
    private readonly sessions: SessionService,
    private readonly users: UsersService,
  ) {}

  private openStaffSession(res: Response, issued: IssuedSession) {
    this.sessions.setCookies(res, issued);
    return { user: this.users.toPrincipal(issued.user, "STAFF") };
  }

  @Public()
  @HttpCode(200)
  @Post("login")
  async login(
    @Body(zodPipe(staffLoginSchema)) body: { email: string; password: string },
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.staffAuth.login(body.email, body.password, requestInfo(req)));
  }

  @Public()
  @HttpCode(200)
  @Post("mfa")
  async verifyTotp(
    @Body(zodPipe(totpCodeSchema)) body: { ticket: string; code: string },
    @AuthRequest() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
  ) {
    const issued = await this.staffAuth.verifyMfa(body.ticket, body.code, requestInfo(req));
    return ok({
      ...this.openStaffSession(res, issued),
      recoveryCodesLeft: await this.mfa.recoveryCodesLeft(issued.user.id),
    });
  }

  @Public()
  @HttpCode(200)
  @Post("recovery")
  async recovery(
    @Body(zodPipe(recoveryCodeSchema)) body: { ticket: string; code: string },
    @AuthRequest() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { recoveryCodesLeft, ...session } = await this.staffAuth.verifyRecovery(
      body.ticket,
      body.code,
      requestInfo(req),
    );
    const issued: IssuedSession = {
      token: session.token,
      csrfToken: session.csrfToken,
      session: session.session,
      user: session.user,
    };
    return ok({ ...this.openStaffSession(res, issued), recoveryCodesLeft });
  }

  @Public()
  @HttpCode(200)
  @Post("accept-invitation")
  async accept(
    @Body(zodPipe(acceptInvitationSchema)) body: { token: string; password: string; fullName?: string },
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.invitations.accept(body.token, body.password, body.fullName, requestInfo(req)));
  }

  /** Step 1 of enrollment: a fresh TOTP secret + otpauth URI (the web app renders the QR code locally). */
  @Public()
  @HttpCode(200)
  @Post("enroll")
  async enroll(@Body(zodPipe(mfaTicketSchema)) body: MfaTicketInput) {
    const challenge = await this.staffAuth.peekChallenge(body.ticket, "ENROLL");
    if (!challenge) throw new ApiError(ApiErrorCode.GONE, CHALLENGE_GONE_MESSAGE);
    const user = await this.users.getById(challenge.userId);
    if (user.mfaEnabled || user.status !== "ACTIVE")
      throw conflict("این حساب قبلاً احراز هویت دو مرحله‌ای دارد یا مسدود است.");
    const email = this.users.emailOf(user);
    const { secret, otpauthUri } = await this.mfa.issuePendingSecret({
      id: user.id,
      email,
      fullName: user.fullName,
    });
    return ok({ secret, otpauthUri, email });
  }

  /** Step 2 of enrollment: verifies the code, enables MFA, issues recovery codes + the first staff session. */
  @Public()
  @HttpCode(200)
  @Post("enroll/confirm")
  async enrollConfirm(
    @Body(zodPipe(totpCodeSchema)) body: { ticket: string; code: string },
    @AuthRequest() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { recoveryCodes, token, csrfToken, session, user } = await this.staffAuth.confirmEnrollment(
      body.ticket,
      body.code,
      requestInfo(req),
    );
    return ok({ ...this.openStaffSession(res, { token, csrfToken, session, user }), recoveryCodes });
  }

  @Kinds("STAFF")
  @Get("me")
  me(@CurrentUser() principal: PrincipalUser, @AuthRequest() req: RequestWithAuth) {
    return ok({ user: this.users.toPrincipal(req.user!, principal.kind) });
  }

  @Kinds("STAFF")
  @HttpCode(200)
  @Post("password")
  async changePassword(
    @Body(zodPipe(passwordChangeSchema)) body: { currentPassword: string; newPassword: string },
    @CurrentUser() principal: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(
      await this.staffAuth.changePassword(
        principal.userId,
        body.currentPassword,
        body.newPassword,
        principal.sessionId,
        requestInfo(req),
      ),
    );
  }
}
