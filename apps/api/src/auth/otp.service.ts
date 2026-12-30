import { Inject, Injectable } from "@nestjs/common";
import { ApiErrorCode, displayPhone } from "@raderah/shared";
import { AuditAction, AuditService } from "../audit/index.js";
import { ApiError, hmacSha256, randomDigits, safeEqual } from "../common/index.js";
import { FieldCipher } from "../crypto/index.js";
import { AppConfigService } from "../config/index.js";
import { PrismaService } from "../prisma/index.js";
import { RateLimitService, type RateLimitResult } from "../ratelimit/index.js";
import { SmsService } from "../sms/index.js";
import type { User } from "../generated/prisma/client.js";
import { UsersService } from "../users/users.service.js";
import type { RequestInfo } from "./principal.js";

export interface OtpRequestResult {
  sent: true;
  /** seconds until another code may be requested for this phone */
  resendAfterSeconds: number;
  /** seconds the code stays valid */
  expiresInSeconds: number;
}

export const INVALID_CODE_MESSAGE = "کد تایید نامعتبر یا منقضی شده است.";

const invalidCode = () =>
  new ApiError(ApiErrorCode.VALIDATION_FAILED, INVALID_CODE_MESSAGE, {
    details: { code: INVALID_CODE_MESSAGE },
  });

/**
 * Student one-time passwords. Codes are generated with a CSPRNG, stored only as HMAC-SHA-256
 * (never in plaintext), expire after OTP_TTL_SECONDS, are single-use, and are protected by
 * attempt limits + per-phone and per-IP quotas (shared Redis in production).
 */
@Injectable()
export class OtpService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(FieldCipher) private readonly cipher: FieldCipher,
    private readonly config: AppConfigService,
    private readonly rateLimit: RateLimitService,
    private readonly sms: SmsService,
    private readonly users: UsersService,
    private readonly audit: AuditService,
  ) {}

  private mac(phone: string, code: string): string {
    return hmacSha256(this.config.env.OTP_HMAC_SECRET, `${phone}|${code}`);
  }

  private async guard(
    result: RateLimitResult,
    phone: string,
    req: RequestInfo,
    subject: string,
  ): Promise<void> {
    if (result.allowed) return;
    this.audit.log({
      action: AuditAction.AUTH_OTP_RATE_LIMITED,
      entityType: "otp",
      metadata: { subject, phone: displayPhone(phone) },
      req,
    });
    throw new ApiError(
      ApiErrorCode.RATE_LIMITED,
      "درخواست‌ها بیش از حد مجاز است؛ کمی صبر کن و دوباره تلاش کن.",
      {
        details: { retryAfterSeconds: result.retryAfterSeconds },
      },
    );
  }

  private async consume(
    key: string | undefined,
    limit: number,
    windowSeconds: number,
    phone: string,
    req: RequestInfo,
    subject: string,
  ) {
    if (!key) return; // no client IP → nothing to key on (the per-phone quota still applies)
    await this.guard(await this.rateLimit.consume(key, limit, windowSeconds), phone, req, subject);
  }

  /** Generates and sends a new code for `phone` (E.164). */
  async request(phone: string, req: RequestInfo): Promise<OtpRequestResult> {
    const env = this.config.env;
    await this.consume(req.ip && `otp:req:ip:${req.ip}`, env.OTP_MAX_PER_IP_PER_HOUR, 3600, phone, req, "ip");
    await this.consume(`otp:req:phone:${phone}`, env.OTP_MAX_PER_PHONE_PER_HOUR, 3600, phone, req, "phone");

    const now = Date.now();
    const sealed = this.cipher.encrypt(phone);
    const cooldownMs = env.OTP_RESEND_COOLDOWN_SECONDS * 1000;
    // resend cooldown: a still-valid code requested recently keeps its cooldown
    const recent = await this.prisma.otpRequest.findFirst({
      where: {
        phone: sealed,
        consumedAt: null,
        expiresAt: { gt: new Date(now) },
        createdAt: { gt: new Date(now - cooldownMs) },
      },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    if (recent) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((recent.createdAt.getTime() + cooldownMs - now) / 1000),
      );
      this.audit.log({
        action: AuditAction.AUTH_OTP_RATE_LIMITED,
        entityType: "otp",
        metadata: { subject: "cooldown", phone: displayPhone(phone) },
        req,
      });
      throw new ApiError(ApiErrorCode.RATE_LIMITED, "کد قبلی هنوز معتبر است؛ کمی صبر کن.", {
        details: { retryAfterSeconds },
      });
    }

    const code = randomDigits(6);
    const expiresAt = new Date(now + env.OTP_TTL_SECONDS * 1000);
    // every older code for this phone is invalidated — only the newest one can ever be used
    const [, created] = await this.prisma.$transaction([
      this.prisma.otpRequest.updateMany({
        where: { phone: sealed, consumedAt: null },
        data: { consumedAt: new Date(now) },
      }),
      this.prisma.otpRequest.create({ data: { phone: sealed, codeHmac: this.mac(phone, code), expiresAt } }),
    ]);

    // Delivery is only reported as sent when the provider confirms it.
    const delivery = await this.sms.sendOtp(displayPhone(phone), code);
    if (delivery.status !== "SENT") {
      await this.prisma.otpRequest.update({ where: { id: created.id }, data: { consumedAt: new Date() } });
      this.audit.log({
        action: AuditAction.AUTH_OTP_FAILED,
        entityType: "otp",
        metadata: { reason: "delivery_failed", provider: delivery.provider, phone: displayPhone(phone) },
        req,
      });
      throw new ApiError(ApiErrorCode.SERVICE_UNAVAILABLE, "ارسال پیامک ممکن نشد؛ کمی بعد دوباره تلاش کن.");
    }
    this.audit.log({
      action: AuditAction.AUTH_OTP_REQUESTED,
      entityType: "otp",
      metadata: { phone: displayPhone(phone), provider: delivery.provider },
      req,
    });
    return {
      sent: true,
      resendAfterSeconds: env.OTP_RESEND_COOLDOWN_SECONDS,
      expiresInSeconds: env.OTP_TTL_SECONDS,
    };
  }

  /** Verifies a code for `phone`; on success the code is consumed and the (existing or new) student is returned. */
  async verify(phone: string, code: string, req: RequestInfo): Promise<User> {
    const env = this.config.env;
    await this.consume(
      req.ip && `otp:verify:ip:${req.ip}`,
      env.OTP_MAX_PER_IP_PER_HOUR * 3,
      3600,
      phone,
      req,
      "ip",
    );
    const sealed = this.cipher.encrypt(phone);
    const row = await this.prisma.otpRequest.findFirst({
      where: { phone: sealed, consumedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    });
    const fail = (reason: string): never => {
      this.audit.log({
        action: AuditAction.AUTH_OTP_FAILED,
        entityType: "otp",
        metadata: { reason, phone: displayPhone(phone) },
        req,
      });
      throw invalidCode();
    };
    if (!row) return fail("no_code");

    // only attempts against a live code count for the per-phone quota: strangers sending random
    // codes to a number with no pending code must not be able to lock its owner out (the atomic
    // per-code counter below is what stops guessing)
    await this.consume(
      `otp:verify:phone:${phone}`,
      env.OTP_VERIFY_MAX_ATTEMPTS_PER_PHONE_PER_HOUR,
      3600,
      phone,
      req,
      "phone",
    );

    // claim an attempt atomically; over the per-code attempt limit the code is dead
    const claimed = await this.prisma.otpRequest.updateMany({
      where: {
        id: row.id,
        consumedAt: null,
        attempts: { lt: env.OTP_VERIFY_MAX_ATTEMPTS_PER_PHONE_PER_HOUR },
      },
      data: { attempts: { increment: 1 } },
    });
    if (claimed.count === 0) fail("attempts_exhausted");

    if (!safeEqual(this.mac(phone, code), row.codeHmac)) fail("mismatch");

    // single use: exactly one concurrent request can consume the row
    const consumed = await this.prisma.otpRequest.updateMany({
      where: { id: row.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (consumed.count !== 1) fail("already_used");

    const { user } = await this.users.findOrCreateStudent(phone, req);
    if (user.status !== "ACTIVE") throw new ApiError(ApiErrorCode.FORBIDDEN, "این حساب مسدود شده است.");
    if (user.role !== "STUDENT")
      throw new ApiError(ApiErrorCode.FORBIDDEN, "کارمندان با ایمیل و رمز عبور وارد می‌شوند.");
    return user;
  }
}
