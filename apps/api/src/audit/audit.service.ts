import { Injectable, type OnModuleDestroy } from "@nestjs/common";
import type { Prisma } from "../generated/prisma/client.js";
import { maskEmail, maskPhone } from "../common/crypto.js";
import { PrismaService } from "../prisma/index.js";

/** Names of every audited action (kept in one place so the admin UI can label/filter them). */
export const AuditAction = {
  AUTH_OTP_REQUESTED: "auth.otp.requested",
  AUTH_OTP_FAILED: "auth.otp.failed",
  AUTH_OTP_RATE_LIMITED: "auth.otp.rate_limited",
  AUTH_STUDENT_LOGIN: "auth.student.login",
  AUTH_STAFF_LOGIN_FAILED: "auth.staff.login_failed",
  AUTH_STAFF_LOCKED: "auth.staff.locked",
  AUTH_STAFF_LOGIN: "auth.staff.login",
  AUTH_MFA_FAILED: "auth.mfa.failed",
  AUTH_MFA_RECOVERY_USED: "auth.mfa.recovery_used",
  AUTH_LOGOUT: "auth.logout",
  AUTH_SESSION_REVOKED: "auth.session.revoked",
  USER_CREATED: "user.created",
  USER_STATUS_CHANGED: "user.status_changed",
  USER_ROLE_CHANGED: "user.role_changed",
  USER_PROFILE_UPDATED: "user.profile_updated",
  USER_PASSWORD_CHANGED: "user.password_changed",
  USER_MFA_ENROLLED: "user.mfa_enrolled",
  USER_MFA_RESET: "user.mfa_reset",
  /** personal data erased in place (privacy/GDPR-style removal request) — the audit row itself is kept */
  USER_ANONYMIZED: "user.anonymized",
  STAFF_INVITED: "staff.invited",
  STAFF_INVITATION_REVOKED: "staff.invitation_revoked",
  STAFF_INVITATION_ACCEPTED: "staff.invitation_accepted",
  SETTING_CHANGED: "setting.changed",
  /* content — Phase 2 */
  CONTENT_MAJOR_CREATED: "content.major_created",
  CONTENT_MAJOR_UPDATED: "content.major_updated",
  CONTENT_MAJOR_DELETED: "content.major_deleted",
  CONTENT_CATEGORY_CREATED: "content.category_created",
  CONTENT_CATEGORY_UPDATED: "content.category_updated",
  CONTENT_CATEGORY_DELETED: "content.category_deleted",
  CONTENT_COURSE_CREATED: "content.course_created",
  CONTENT_COURSE_UPDATED: "content.course_updated",
  CONTENT_COURSE_DELETED: "content.course_deleted",
  CONTENT_ITEMS_REPLACED: "content.items_replaced",
  CONTENT_ITEM_DELETED: "content.item_deleted",
  /* automotive topics — content update 2026-12-31 */
  CONTENT_AUTO_TOPIC_CREATED: "content.auto_topic_created",
  CONTENT_AUTO_TOPIC_UPDATED: "content.auto_topic_updated",
  CONTENT_AUTO_TOPIC_DELETED: "content.auto_topic_deleted",
  /* learning — Phase 2 */
  ENROLLMENT_CREATED: "learning.enrollment_created",
  ENROLLMENT_CANCELLED: "learning.enrollment_cancelled",
  ENROLLMENT_REACTIVATED: "learning.enrollment_reactivated",
  ENROLLMENT_STATUS_CHANGED: "learning.enrollment_status_changed",
  COURSE_COMPLETED: "learning.course_completed",
  REVIEW_SUBMITTED: "learning.review_submitted",
  REVIEW_DELETED: "learning.review_deleted",
  REVIEW_MODERATED: "learning.review_moderated",
  /* SpotPlayer licences — Phase 3 */
  SPOT_LICENCE_ISSUED: "spot.licence_issued",
  SPOT_LICENCE_FAILED: "spot.licence_failed",
  SPOT_LICENCE_REVOKED: "spot.licence_revoked",
  SPOT_LICENCE_RESTORED: "spot.licence_restored",
  /* files & articles — Phase 4 */
  FILE_CREATED: "library.file_created",
  FILE_UPDATED: "library.file_updated",
  FILE_DELETED: "library.file_deleted",
  ARTICLE_CREATED: "library.article_created",
  ARTICLE_UPDATED: "library.article_updated",
  ARTICLE_DELETED: "library.article_deleted",

  /* billing — Phase 5 */
  ORDER_CREATED: "billing.order_created",
  ORDER_CANCELLED: "billing.order_cancelled",
  ORDER_PAID: "billing.order_paid",
  ORDER_REFUNDED: "billing.order_refunded",
  PAYMENT_INITIATED: "billing.payment_initiated",
  PAYMENT_PAID: "billing.payment_paid",
  PAYMENT_FAILED: "billing.payment_failed",
  WALLET_ADJUSTED: "billing.wallet_adjusted",

  /* administration — Phase 6 */
  SETTINGS_UPDATED: "settings.updated",
  NOTIFICATIONS_BROADCAST: "notifications.broadcast",
  MESSAGE_STATUS_CHANGED: "contact.message_status_changed",
} as const;
export type AuditActionName = (typeof AuditAction)[keyof typeof AuditAction];

export interface AuditInput {
  action: string;
  actorId?: string | null;
  actorName?: string | null;
  entityType?: string;
  entityId?: string | number | null;
  /** Free-form JSON. Never include secrets, passwords, OTP codes or tokens. */
  metadata?: Record<string, unknown>;
  /** request → ip, user agent and correlation id are copied */
  req?: {
    ip?: string;
    id?: string;
    userAgent?: string;
    headers?: Record<string, string | string[] | undefined>;
  };
}

/** Keys that must never reach the audit trail. */
const SECRET_KEYS = /secret|password|token|code|otp|apikey|api_key|authorization|cookie/i;

/** Masks phone numbers / e-mails inside metadata strings and drops secret-looking keys. */
export const sanitizeMetadata = (meta?: Record<string, unknown>): Prisma.InputJsonValue | undefined => {
  if (!meta) return undefined;
  // strings are masked, secret-looking keys dropped — at every depth
  const clean = (value: unknown, depth: number): unknown => {
    if (typeof value === "string") return maskString(value);
    if (value === null || value === undefined || typeof value !== "object") return value ?? null;
    if (depth > 3) return "[deep]";
    if (Array.isArray(value)) return value.map((v) => clean(v, depth + 1));
    if (value instanceof Date) return value.toISOString();
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEYS.test(k)) continue;
      out[k] = clean(v, depth + 1);
    }
    return out;
  };
  return clean(meta, 0) as Prisma.InputJsonValue;
};

const maskString = (s: string): string => {
  const m = s.match(/^[\w.+-]+@[\w-]+\.[\w.-]+$/);
  if (m) return maskEmail(s);
  return s.replace(/\+989\d{9}|09\d{9}/g, (p) => maskPhone(p.replace(/^\+98/, "0")));
};

/**
 * Append-only audit trail. Writes are serialized and never throw into the business flow (a failed
 * audit write is reported in the server log, not surfaced to the user).
 */
@Injectable()
export class AuditService implements OnModuleDestroy {
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly prisma: PrismaService) {}

  log(input: AuditInput): void {
    this.queue = this.queue
      .then(async () => {
        const headerUa = input.req?.headers?.["user-agent"];
        const ua = input.req?.userAgent ?? (Array.isArray(headerUa) ? headerUa[0] : headerUa);
        await this.prisma.auditLog.create({
          data: {
            action: input.action,
            actorId: input.actorId ?? undefined,
            actorName: input.actorName ?? undefined,
            entityType: input.entityType ?? undefined,
            entityId:
              input.entityId === null || input.entityId === undefined ? undefined : String(input.entityId),
            metadata: sanitizeMetadata(input.metadata),
            ip: input.req?.ip ?? undefined,
            userAgent: ua ? ua.slice(0, 300) : undefined,
            requestId: input.req?.id ?? undefined,
          },
        });
      })
      .catch((e: unknown) => {
        console.error(`[audit] failed to write ${input.action}: ${e instanceof Error ? e.message : e}`);
      });
  }

  /** Wait for queued writes (tests, graceful shutdown). */
  async flush(): Promise<void> {
    await this.queue;
  }

  async onModuleDestroy(): Promise<void> {
    await this.flush();
  }
}
