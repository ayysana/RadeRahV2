import { Injectable } from "@nestjs/common";
import { ApiErrorCode } from "@raderah/shared";
import { ApiError } from "../common/index.js";
import type { ContactCreateInput, ContactMessageDto, ContactStatus, ContactStatusInput } from "@raderah/shared";
import { AuditAction, AuditService } from "../audit/index.js";
import { FieldCipher } from "../crypto/index.js";
import { PrismaService } from "../prisma/index.js";
import { RateLimitService } from "../ratelimit/index.js";
import type { PrincipalUser, RequestInfo } from "../auth/principal.js";

/** contact form: a few messages per IP per hour (each one lands in the staff inbox) */
export const CONTACT_PER_IP = { limit: 5, windowSec: 3600 };

/** `0912…`, `+98912…`, `98912…` → E.164 `+98912…` */
export const toE164 = (phone: string): string => `+98${phone.replace(/^(?:\+98|0098|98|0)/, "")}`;

const toDto = (cipher: FieldCipher, m: {
  id: string; name: string; emailEnc: string | null; phoneEnc: string | null; subject: string; body: string;
  status: string; readAt: Date | null; createdAt: Date;
}): ContactMessageDto => {
  const open = (sealed: string | null): string | null => {
    if (!sealed) return null;
    try {
      return cipher.decrypt(sealed);
    } catch {
      return null; // unreadable sealed value
    }
  };
  return { id: m.id, name: m.name, email: open(m.emailEnc), phone: open(m.phoneEnc), subject: m.subject, body: m.body, status: m.status as ContactStatus, readAt: m.readAt?.toISOString() ?? null, createdAt: m.createdAt.toISOString() };
};

/** "ارتباط با ما" inbox: public submissions, staff-only reading and triage. */
@Injectable()
export class ContactService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cipher: FieldCipher,
    private readonly rateLimit: RateLimitService,
    private readonly audit: AuditService,
  ) {}

  async submit(input: ContactCreateInput, req: RequestInfo): Promise<{ accepted: true }> {
    const limit = await this.rateLimit.consume(`contact:ip:${req.ip ?? "unknown"}`, CONTACT_PER_IP.limit, CONTACT_PER_IP.windowSec);
    if (!limit.allowed) {
      throw new ApiError(ApiErrorCode.RATE_LIMITED, "پیام‌های زیادی از این اتصال ارسال شده؛ کمی بعد دوباره تلاش کن.", {
        details: { retryAfterSeconds: limit.retryAfterSeconds },
      });
    }
    await this.prisma.contactMessage.create({
      data: {
        name: input.name,
        emailEnc: input.email ? this.cipher.encrypt(input.email.toLowerCase()) : null,
        phoneEnc: input.phone ? this.cipher.encrypt(toE164(input.phone)) : null,
        subject: input.subject,
        body: input.body,
        ip: req.ip?.slice(0, 64) ?? null,
        userAgent: req.userAgent?.slice(0, 300) ?? null,
      },
    });
    return { accepted: true };
  }

  async list(query: { page: number; pageSize: number; status?: ContactStatus; q?: string }): Promise<{ items: ContactMessageDto[]; total: number }> {
    const where = { ...(query.status ? { status: query.status } : {}), ...(query.q ? { subject: { contains: query.q.trim(), mode: "insensitive" as const } } : {}) };
    const [total, rows] = await Promise.all([
      this.prisma.contactMessage.count({ where }),
      this.prisma.contactMessage.findMany({ where, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
    ]);
    return { items: rows.map((r) => toDto(this.cipher, r)), total };
  }

  async setStatus(id: string, input: ContactStatusInput, actor: PrincipalUser, req: RequestInfo): Promise<ContactMessageDto> {
    const row = await this.prisma.contactMessage.findUnique({ where: { id } });
    if (!row) throw new ApiError(ApiErrorCode.NOT_FOUND, "پیام پیدا نشد.", {});
    const updated = await this.prisma.contactMessage.update({ where: { id }, data: { status: input.status, readAt: input.status === "NEW" ? null : row.readAt ?? new Date() } });
    this.audit.log({ action: AuditAction.MESSAGE_STATUS_CHANGED, actorId: actor.userId, actorName: actor.fullName, entityType: "contact_message", entityId: id, metadata: { status: input.status }, req });
    return toDto(this.cipher, updated);
  }
}
