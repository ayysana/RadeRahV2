import { Inject, Injectable } from "@nestjs/common";
import {
  ApiErrorCode,
  ROLE_LABELS,
  canAssignRole,
  type Role,
  type StaffInvitationInput,
} from "@raderah/shared";
import { AuditAction, AuditService } from "../audit/index.js";
import { ApiError, conflict, forbidden, randomToken, sha256 } from "../common/index.js";
import { FieldCipher } from "../crypto/index.js";
import { AppConfigService } from "../config/index.js";
import { MailService } from "../mail/index.js";
import { invitationMail } from "../mail/templates.js";
import { PrismaService } from "../prisma/index.js";
import { UsersService } from "../users/users.service.js";
import type { StaffInvitation, User } from "../generated/prisma/client.js";
import { hashPassword } from "./password.js";
import type { PrincipalUser, RequestInfo } from "./principal.js";
import { StaffAuthService } from "./staff-auth.service.js";

export interface InvitationDto {
  id: string;
  email: string;
  fullName: string | null;
  role: Role;
  invitedById: string | null;
  createdAt: string;
  expiresAt: string;
}

const GONE_MESSAGE = "این دعوت نامعتبر، استفاده‌شده یا منقضی شده است.";

/**
 * Staff provisioning is invitation-only: an authorised admin invites an e-mail address, the mail
 * carries a single-use token (72 h) and the invitee sets their own password + TOTP. No default
 * password ever exists anywhere in the system.
 */
@Injectable()
export class StaffInvitationService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(FieldCipher) private readonly cipher: FieldCipher,
    private readonly users: UsersService,
    private readonly staffAuth: StaffAuthService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
  ) {}

  private toDto(row: StaffInvitation): InvitationDto {
    return {
      id: row.id,
      email: row.email ? this.cipher.decrypt(row.email) : "",
      fullName: row.fullName ?? null,
      role: row.role as Role,
      invitedById: row.invitedById ?? null,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
    };
  }

  async create(actor: PrincipalUser, input: StaffInvitationInput, req: RequestInfo): Promise<InvitationDto> {
    if (!canAssignRole(actor.role, input.role)) throw forbidden("دعوت با این نقش خارج از اختیارات تو است.");
    const email = input.email.toLowerCase();
    if (await this.users.findByEmail(email)) throw conflict("کاربری با این ایمیل قبلاً ثبت شده است.");

    const token = randomToken(32);
    const expiresAt = new Date(Date.now() + this.config.env.STAFF_INVITATION_TTL_HOURS * 3_600_000);
    const sealedEmail = this.cipher.encrypt(email);
    // a re-invitation invalidates previous pending invitations for the same address
    await this.prisma.staffInvitation.deleteMany({ where: { email: sealedEmail, usedAt: null } });
    const invitation = await this.prisma.staffInvitation.create({
      data: {
        email: sealedEmail,
        fullName: input.fullName,
        role: input.role,
        tokenHash: sha256(token),
        invitedById: actor.userId,
        expiresAt,
      },
    });

    // the web app is hash-routed (approved design keeps HashRouter) — a plain path would land on the home page
    const link = `${this.users.webBaseUrl}/#/staff/accept?token=${encodeURIComponent(token)}`;
    const delivery = await this.mail.send({
      to: email,
      ...invitationMail({
        fullName: input.fullName ?? email.split("@")[0],
        inviterName: actor.fullName,
        roleLabel: ROLE_LABELS[input.role],
        link,
        expiresAt,
      }),
    });
    if (delivery.status !== "SENT") {
      await this.prisma.staffInvitation.delete({ where: { id: invitation.id } });
      this.audit.log({
        action: AuditAction.STAFF_INVITED,
        actorId: actor.userId,
        actorName: actor.fullName,
        entityType: "staff_invitation",
        entityId: invitation.id,
        metadata: { email, role: input.role, outcome: "delivery_failed" },
        req,
      });
      throw new ApiError(ApiErrorCode.SERVICE_UNAVAILABLE, "ارسال ایمیل دعوت ممکن نشد؛ دوباره تلاش کن.");
    }
    this.audit.log({
      action: AuditAction.STAFF_INVITED,
      actorId: actor.userId,
      actorName: actor.fullName,
      entityType: "staff_invitation",
      entityId: invitation.id,
      metadata: { email, role: input.role, outcome: "sent" },
      req,
    });
    return this.toDto(invitation);
  }

  /** Pending invitations (not used, not expired). */
  async listPending(): Promise<InvitationDto[]> {
    const rows = await this.prisma.staffInvitation.findMany({
      where: { usedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    });
    return rows.map((r) => this.toDto(r));
  }

  async revoke(id: string, actor: PrincipalUser, req: RequestInfo): Promise<{ revoked: boolean }> {
    const invitation = await this.prisma.staffInvitation.findUnique({ where: { id } });
    if (!invitation || invitation.usedAt) return { revoked: false };
    // same authority as creating that invitation: an ADMIN with staff.manage may revoke EDITOR
    // invitations, but never a pending SUPER_ADMIN (or ADMIN) invitation
    if (!canAssignRole(actor.role, invitation.role as Role))
      throw forbidden("لغو دعوت با این نقش خارج از اختیارات تو است.");
    const r = await this.prisma.staffInvitation.deleteMany({ where: { id, usedAt: null } });
    this.audit.log({
      action: AuditAction.STAFF_INVITATION_REVOKED,
      actorId: actor.userId,
      actorName: actor.fullName,
      entityType: "staff_invitation",
      entityId: id,
      metadata: { email: this.cipher.decrypt(invitation.email), role: invitation.role },
      req,
    });
    return { revoked: r.count === 1 };
  }

  /** Accept: consumes the invitation, creates the staff account, opens an enrollment challenge. */
  async accept(
    token: string,
    password: string,
    fullName: string | undefined,
    req: RequestInfo,
  ): Promise<{
    enrollmentRequired: true;
    ticket: string;
    expiresIn: number;
    email: string;
    fullName: string;
  }> {
    const invitation = await this.prisma.staffInvitation.findUnique({ where: { tokenHash: sha256(token) } });
    if (!invitation || invitation.usedAt || invitation.expiresAt.getTime() <= Date.now())
      throw new ApiError(ApiErrorCode.GONE, GONE_MESSAGE);
    const email = this.cipher.decrypt(invitation.email);
    const passwordHash = await hashPassword(password);
    const ticket = randomToken(32);
    const ttl = this.config.env.MFA_CHALLENGE_TTL_SECONDS;
    const user = await this.prisma.transaction(async (tx) => {
      // single use — even under concurrent requests exactly one acceptance proceeds
      const consumed = await tx.staffInvitation.updateMany({
        where: { id: invitation.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (consumed.count !== 1) throw new ApiError(ApiErrorCode.GONE, GONE_MESSAGE);
      const created = await tx.user
        .create({
          data: {
            email: invitation.email,
            fullName: fullName ?? invitation.fullName ?? email.split("@")[0],
            role: invitation.role,
            passwordHash,
          },
        })
        .catch((e: unknown) => {
          // a student claimed this e-mail in their profile AFTER the invitation was sent
          // (profile e-mail is unverified): fail with the reason instead of a raw P2002/500
          if (typeof e === "object" && e && "code" in e && (e as { code?: string }).code === "P2002") {
            throw new ApiError(
              ApiErrorCode.CONFLICT,
              "این ایمیل به حساب دیگری تعلق دارد؛ با پشتیبانی تماس بگیر تا دعوت به نشانی دیگری ارسال شود.",
            );
          }
          throw e;
        });
      await tx.mfaChallenge.create({
        data: {
          userId: created.id,
          purpose: "ENROLL",
          tokenHash: sha256(ticket),
          expiresAt: new Date(Date.now() + ttl * 1000),
        },
      });
      return created;
    });
    this.audit.log({
      action: AuditAction.STAFF_INVITATION_ACCEPTED,
      actorId: user.id,
      actorName: user.fullName,
      entityType: "user",
      entityId: user.id,
      metadata: { invitedById: invitation.invitedById, role: invitation.role },
      req,
    });
    this.audit.log({
      action: AuditAction.USER_CREATED,
      actorId: user.id,
      actorName: user.fullName,
      entityType: "user",
      entityId: user.id,
      metadata: { channel: "invitation", role: user.role },
      req,
    });
    return { enrollmentRequired: true, ticket, expiresIn: ttl, email, fullName: user.fullName };
  }

  /** Returns the pending enrollment challenge of a ticket (for the setup page) or null. */
  enrollmentUser(ticket: string): Promise<User | null> {
    return this.staffAuth
      .peekChallenge(ticket, "ENROLL")
      .then((c) => (c ? this.prisma.user.findUnique({ where: { id: c.userId } }) : null));
  }
}
