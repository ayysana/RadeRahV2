import { Inject, Injectable } from "@nestjs/common";
import { ApiErrorCode, isStaffRole } from "@raderah/shared";
import { AuditAction, AuditService } from "../audit/index.js";
import { ApiError, forbidden, invalid, randomToken, sha256 } from "../common/index.js";
import { AppConfigService } from "../config/index.js";
import { PrismaService } from "../prisma/index.js";
import { RateLimitService, type RateLimitResult } from "../ratelimit/index.js";
import { UsersService } from "../users/users.service.js";
import type { MfaChallenge, MfaPurpose, User } from "../generated/prisma/client.js";
import { MFA_CHALLENGE_MAX_ATTEMPTS } from "./auth.constants.js";
import { MfaService } from "./mfa.service.js";
import { dummyHash, hashPassword, verifyPassword } from "./password.js";
import type { RequestInfo } from "./principal.js";
import { SessionService, type IssuedSession } from "./session.service.js";

export type StaffLoginResult =
  | { mfaRequired: true; ticket: string; expiresIn: number }
  | { enrollmentRequired: true; ticket: string; expiresIn: number };

const CHALLENGE_GONE_MESSAGE = "این درخواست منقضی شده است؛ دوباره وارد شو.";
const challengeGone = (): ApiError => new ApiError(ApiErrorCode.GONE, CHALLENGE_GONE_MESSAGE);
/** 401 (not 400): wrong credentials are an authentication failure, with the same wording either way. */
const invalidCredentials = (message = "ایمیل یا رمز عبور نادرست است.") =>
  new ApiError(ApiErrorCode.UNAUTHENTICATED, message);

/**
 * Staff (e-mail + password + mandatory TOTP) authentication. There is no password-only path:
 * a successful password check only issues a short-lived MFA challenge ticket.
 */
@Injectable()
export class StaffAuthService {
  /** built once at boot so unknown accounts pay the same argon2 cost as real ones */
  private readonly dummy = dummyHash();

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly mfa: MfaService,
    private readonly sessions: SessionService,
    private readonly rateLimit: RateLimitService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
  ) {}

  private async guard(result: RateLimitResult): Promise<void> {
    if (!result.allowed) {
      throw new ApiError(
        ApiErrorCode.RATE_LIMITED,
        "درخواست‌ها بیش از حد مجاز است؛ کمی صبر کن و دوباره تلاش کن.",
        {
          details: { retryAfterSeconds: result.retryAfterSeconds },
        },
      );
    }
  }

  private lockedUntilError(until: Date): ApiError {
    return new ApiError(ApiErrorCode.ACCOUNT_LOCKED, "این حساب به دلیل تلاش‌های ناموفق موقتاً قفل شده است.", {
      details: { retryAfterSeconds: Math.max(1, Math.ceil((until.getTime() - Date.now()) / 1000)) },
    });
  }

  async login(email: string, password: string, req: RequestInfo): Promise<StaffLoginResult> {
    const env = this.config.env;
    const windowSeconds = env.LOGIN_LOCK_MINUTES * 60;
    await this.guard(
      await this.rateLimit.consume(`staff:login:ip:${req.ip}`, env.LOGIN_MAX_FAILURES * 4, windowSeconds),
    );
    await this.guard(
      await this.rateLimit.consume(
        `staff:login:email:${sha256(email)}`,
        env.LOGIN_MAX_FAILURES + 5,
        windowSeconds,
      ),
    );

    const user = await this.users.findByEmail(email);
    if (!user || !isStaffRole(user.role) || !user.passwordHash) {
      await verifyPassword(await this.dummy, password); // constant-time path for unknown accounts
      this.audit.log({
        action: AuditAction.AUTH_STAFF_LOGIN_FAILED,
        entityType: "user",
        metadata: { reason: "unknown_account", email },
        req,
      });
      throw invalidCredentials();
    }
    // The password is checked first: a locked or suspended account is only revealed to someone
    // who proves they know it. A stranger gets the same generic 401 whether the account exists,
    // is suspended or is locked — and a wrong password on a locked account keeps the lock.
    const now = Date.now();
    const lockedNow = !!user.lockedUntil && user.lockedUntil.getTime() > now;
    const ok = await verifyPassword(user.passwordHash, password);
    if (!ok) {
      // an expired lock starts counting from zero again
      const lockExpired = !!user.lockedUntil && user.lockedUntil.getTime() <= now;
      const count = lockExpired ? 1 : user.failedLoginCount + 1;
      const lockedUntil =
        count >= env.LOGIN_MAX_FAILURES ? new Date(now + env.LOGIN_LOCK_MINUTES * 60_000) : null;
      await this.prisma.user.update({
        where: { id: user.id },
        data: { failedLoginCount: count, lockedUntil: lockedNow ? user.lockedUntil : lockedUntil },
      });
      if (lockedUntil || lockedNow) {
        this.audit.log({
          action: AuditAction.AUTH_STAFF_LOCKED,
          actorId: user.id,
          actorName: user.fullName,
          entityType: "user",
          entityId: user.id,
          metadata: { failures: count, kept: lockedNow },
          req,
        });
      }
      this.audit.log({
        action: AuditAction.AUTH_STAFF_LOGIN_FAILED,
        actorId: user.id,
        actorName: user.fullName,
        entityType: "user",
        entityId: user.id,
        metadata: { reason: lockedNow ? "locked_account" : "password", failures: count },
        req,
      });
      // identical wording for known/unknown/locked/suspended accounts (no enumeration oracle)
      throw invalidCredentials();
    }
    if (user.status !== "ACTIVE") throw forbidden("این حساب مسدود شده است.");
    if (lockedNow) {
      this.audit.log({
        action: AuditAction.AUTH_STAFF_LOCKED,
        actorId: user.id,
        actorName: user.fullName,
        entityType: "user",
        entityId: user.id,
        metadata: { reason: "locked_account" },
        req,
      });
      throw this.lockedUntilError(user.lockedUntil!);
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, lockedUntil: null },
    });
    const enrollmentRequired = !user.mfaEnabled;
    const { ticket } = await this.createChallenge(user.id, enrollmentRequired ? "ENROLL" : "LOGIN");
    const expiresIn = env.MFA_CHALLENGE_TTL_SECONDS;
    return enrollmentRequired
      ? { enrollmentRequired: true, ticket, expiresIn }
      : { mfaRequired: true, ticket, expiresIn };
  }

  async verifyMfa(ticket: string, code: string, req: RequestInfo): Promise<IssuedSession> {
    const challenge = await this.claim(ticket, "LOGIN");
    const user = await this.prisma.user.findUnique({ where: { id: challenge.userId } });
    if (!user || user.status !== "ACTIVE" || !user.mfaEnabled) throw challengeGone();
    const verified = await this.mfa.verifyLoginCode(user.id, code);
    if (!verified) {
      this.audit.log({
        action: AuditAction.AUTH_MFA_FAILED,
        actorId: user.id,
        actorName: user.fullName,
        entityType: "user",
        entityId: user.id,
        metadata: { stage: "login", method: "totp" },
        req,
      });
      throw invalid("کد یک‌بارمصرف نادرست است.");
    }
    return this.finish(challenge, verified, AuditAction.AUTH_STAFF_LOGIN, { method: "totp" }, req);
  }

  async verifyRecovery(
    ticket: string,
    code: string,
    req: RequestInfo,
  ): Promise<IssuedSession & { recoveryCodesLeft: number }> {
    const challenge = await this.claim(ticket, "LOGIN");
    const user = await this.prisma.user.findUnique({ where: { id: challenge.userId } });
    if (!user || user.status !== "ACTIVE" || !user.mfaEnabled) throw challengeGone();
    const ok = await this.mfa.consumeRecoveryCode(user.id, code);
    if (!ok) {
      this.audit.log({
        action: AuditAction.AUTH_MFA_FAILED,
        actorId: user.id,
        actorName: user.fullName,
        entityType: "user",
        entityId: user.id,
        metadata: { stage: "login", method: "recovery" },
        req,
      });
      throw invalid("کد بازیابی نادرست یا قبلاً استفاده شده است.");
    }
    const issued = await this.finish(
      challenge,
      user,
      AuditAction.AUTH_MFA_RECOVERY_USED,
      { method: "recovery" },
      req,
    );
    return { ...issued, recoveryCodesLeft: await this.mfa.recoveryCodesLeft(user.id) };
  }

  /** Completes MFA enrollment (first sign-in after accepting an invitation) and opens the staff session. */
  async confirmEnrollment(
    ticket: string,
    code: string,
    req: RequestInfo,
  ): Promise<IssuedSession & { recoveryCodes: string[] }> {
    const challenge = await this.claim(ticket, "ENROLL");
    const user = await this.prisma.user.findUnique({ where: { id: challenge.userId } });
    if (!user || user.status !== "ACTIVE" || user.mfaEnabled) throw challengeGone();
    const result = await this.mfa.confirmEnrollment(user.id, code);
    if (!result) {
      this.audit.log({
        action: AuditAction.AUTH_MFA_FAILED,
        actorId: user.id,
        actorName: user.fullName,
        entityType: "user",
        entityId: user.id,
        metadata: { stage: "enroll", method: "totp" },
        req,
      });
      throw invalid("کد نادرست است؛ ساعت گوشی را بررسی کن و دوباره تلاش کن.");
    }
    if (!(await this.consume(challenge.id))) throw challengeGone();
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const issued = await this.sessions.create(result.user, "STAFF", req);
    this.audit.log({
      action: AuditAction.USER_MFA_ENROLLED,
      actorId: user.id,
      actorName: user.fullName,
      entityType: "user",
      entityId: user.id,
      req,
    });
    this.audit.log({
      action: AuditAction.AUTH_STAFF_LOGIN,
      actorId: user.id,
      actorName: user.fullName,
      entityType: "user",
      entityId: user.id,
      metadata: { method: "enrollment" },
      req,
    });
    return { ...issued, recoveryCodes: result.recoveryCodes };
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    currentSessionId: string | undefined,
    req: RequestInfo,
  ): Promise<{ revokedSessions: number }> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.passwordHash) throw forbidden("این حساب با رمز عبور کار نمی‌کند.");
    if (!(await verifyPassword(user.passwordHash, currentPassword))) throw invalid("رمز فعلی نادرست است.");
    if (await verifyPassword(user.passwordHash, newPassword))
      throw invalid("رمز جدید باید متفاوت از رمز فعلی باشد.");
    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(newPassword) },
    });
    const revokedSessions = await this.sessions.revokeAllForUser(
      user.id,
      "password_change",
      currentSessionId,
    );
    this.audit.log({
      action: AuditAction.USER_PASSWORD_CHANGED,
      actorId: user.id,
      actorName: user.fullName,
      entityType: "user",
      entityId: user.id,
      metadata: { revokedSessions },
      req,
    });
    return { revokedSessions };
  }

  // ---------- challenges ----------
  async createChallenge(userId: string, purpose: MfaPurpose): Promise<{ ticket: string; expiresAt: Date }> {
    const ticket = randomToken(32);
    const expiresAt = new Date(Date.now() + this.config.env.MFA_CHALLENGE_TTL_SECONDS * 1000);
    await this.prisma.mfaChallenge.create({
      data: { userId, purpose, tokenHash: sha256(ticket), expiresAt },
    });
    return { ticket, expiresAt };
  }

  /** Non-consuming lookup (for enrollment setup pages that must not burn an attempt). */
  async peekChallenge(ticket: string, purpose: MfaPurpose): Promise<MfaChallenge | null> {
    const challenge =
      typeof ticket === "string" && ticket.length >= 16
        ? await this.prisma.mfaChallenge.findUnique({ where: { tokenHash: sha256(ticket) } })
        : null;
    if (
      !challenge ||
      challenge.purpose !== purpose ||
      challenge.consumedAt ||
      challenge.expiresAt.getTime() <= Date.now()
    )
      return null;
    return challenge;
  }

  private async claim(ticket: string, purpose: MfaPurpose): Promise<MfaChallenge> {
    const challenge = await this.peekChallenge(ticket, purpose);
    if (!challenge) throw challengeGone();
    const r = await this.prisma.mfaChallenge.updateMany({
      where: { id: challenge.id, consumedAt: null, attempts: { lt: MFA_CHALLENGE_MAX_ATTEMPTS } },
      data: { attempts: { increment: 1 } },
    });
    if (r.count === 0) throw challengeGone();
    return challenge;
  }

  private async consume(challengeId: string): Promise<boolean> {
    const r = await this.prisma.mfaChallenge.updateMany({
      where: { id: challengeId, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    return r.count === 1;
  }

  private async finish(
    challenge: MfaChallenge,
    user: User,
    action: string,
    metadata: Record<string, unknown>,
    req: RequestInfo,
  ): Promise<IssuedSession> {
    if (!(await this.consume(challenge.id))) throw challengeGone(); // ticket is single-use
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const issued = await this.sessions.create(user, "STAFF", req);
    this.audit.log({
      action,
      actorId: user.id,
      actorName: user.fullName,
      entityType: "user",
      entityId: user.id,
      metadata,
      req,
    });
    return issued;
  }
}
