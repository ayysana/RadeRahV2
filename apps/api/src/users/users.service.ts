import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  ApiErrorCode,
  canAssignRole,
  displayPhone,
  type Paged,
  type PrincipalDto,
  type Role,
  type SessionKind,
  normalizePhone,
} from "@raderah/shared";
import { AuditAction, AuditService } from "../audit/index.js";
import { WalletService } from "../billing/index.js";
import { ApiError, conflict, forbidden, invalid, notFound, paged, pageMeta } from "../common/index.js";
import { FieldCipher, FieldCipherError } from "../crypto/index.js";
import { AppConfigService } from "../config/index.js";
import { PrismaService } from "../prisma/index.js";
import type { Prisma, User, UserStatus } from "../generated/prisma/client.js";
import type { PrincipalUser, RequestInfo } from "../auth/principal.js";

/** Name given to a student account at first OTP login (replaced by the user right away). */
export const PLACEHOLDER_NAME = "دانش‌آموز جدید";

export const isPlaceholderName = (name: string): boolean => name === PLACEHOLDER_NAME;

export interface ListUsersQuery {
  page: number;
  pageSize: number;
  q?: string;
  role?: Role;
  status?: UserStatus;
}

export interface UserListItem {
  id: string;
  fullName: string;
  role: Role;
  status: UserStatus;
  phone: string | null;
  email: string | null;
  mfaEnabled: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface ProfileUpdateInput {
  fullName?: string;
  email?: string;
}

export const isUniqueViolation = (e: unknown): boolean =>
  typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";

/**
 * Users: every personal-data column is sealed with the deterministic field cipher, so lookups by
 * phone/e-mail are equality queries on ciphertext and nothing readable is ever stored.
 */
@Injectable()
export class UsersService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(FieldCipher) private readonly cipher: FieldCipher,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
    private readonly wallet: WalletService,
  ) {}

  private readonly logger = new Logger(UsersService.name);

  // ---------- lookups ----------
  findByPhone(phone: string) {
    return this.prisma.user.findUnique({ where: { phone: this.cipher.encrypt(phone) } });
  }

  findByEmail(email: string) {
    return this.prisma.user.findUnique({ where: { email: this.cipher.encrypt(email.toLowerCase()) } });
  }

  findById(id: string) {
    return this.prisma.user.findUnique({ where: { id } });
  }

  async getById(id: string): Promise<User> {
    const user = await this.findById(id);
    if (!user) throw notFound("کاربر");
    return user;
  }

  /** Student sign-in by phone: existing account or a fresh one (race-safe through the UNIQUE index). */
  async findOrCreateStudent(phone: string, req: RequestInfo): Promise<{ user: User; created: boolean }> {
    const existing = await this.findByPhone(phone);
    if (existing) return { user: existing, created: false };
    try {
      const user = await this.prisma.user.create({
        data: { phone: this.cipher.encrypt(phone), fullName: PLACEHOLDER_NAME },
      });
      this.audit.log({
        action: AuditAction.USER_CREATED,
        actorId: user.id,
        actorName: user.fullName,
        entityType: "user",
        entityId: user.id,
        metadata: { channel: "otp", role: user.role },
        req,
      });
      // the welcome bonus (Phase 5) is granted once per account; never blocks sign-up
      await this.wallet.onStudentCreated(user.id);
      return { user, created: true };
    } catch (e) {
      if (isUniqueViolation(e)) {
        const again = await this.findByPhone(phone);
        if (again) return { user: again, created: false };
      }
      throw e;
    }
  }

  // ---------- decrypted views (never expose raw rows) ----------
  phoneOf(user: Pick<User, "id" | "phone">): string | null {
    return this.open(user, "phone", user.phone);
  }

  emailOf(user: Pick<User, "id" | "email">): string | null {
    return this.open(user, "email", user.email);
  }

  /**
   * Opens a sealed personal-data column for display. A value sealed with another key (key loss or
   * rotation) or corrupted data must never turn a whole list into a 500: that row simply shows no
   * phone/e-mail and the fact is logged — never the value itself.
   */
  private open(user: Pick<User, "id">, column: "phone" | "email", sealed: string | null): string | null {
    if (!sealed) return null;
    try {
      return this.cipher.decrypt(sealed);
    } catch (e) {
      if (!(e instanceof FieldCipherError)) throw e;
      this.logger.warn(`sealed ${column} of user ${user.id} is unreadable with the current key`);
      return null;
    }
  }

  toPrincipal(user: User, kind: SessionKind): PrincipalDto {
    const phone = this.phoneOf(user);
    return {
      id: user.id,
      fullName: user.fullName,
      role: user.role as Role,
      status: user.status,
      phone: phone ? displayPhone(phone) : null,
      email: this.emailOf(user),
      mfaEnabled: user.mfaEnabled,
      sessionKind: kind,
    };
  }

  toListItem(user: User): UserListItem {
    const phone = this.phoneOf(user);
    return {
      id: user.id,
      fullName: user.fullName,
      role: user.role as Role,
      status: user.status,
      phone: phone ? displayPhone(phone) : null,
      email: this.emailOf(user),
      mfaEnabled: user.mfaEnabled,
      createdAt: user.createdAt.toISOString(),
      lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    };
  }

  // ---------- self-service profile ----------
  async completeProfile(userId: string, fullName: string, req: RequestInfo): Promise<User> {
    return this.prisma.transaction(async (tx) => {
      const user = await tx.user.update({ where: { id: userId }, data: { fullName } });
      this.audit.log({
        action: AuditAction.USER_PROFILE_UPDATED,
        actorId: user.id,
        actorName: user.fullName,
        entityType: "user",
        entityId: user.id,
        metadata: { fields: ["fullName"] },
        req,
      });
      return user;
    });
  }

  async updateProfile(userId: string, input: ProfileUpdateInput, req: RequestInfo): Promise<User> {
    const data: Prisma.UserUpdateInput = {};
    const fields: string[] = [];
    if (input.fullName !== undefined) {
      data.fullName = input.fullName;
      fields.push("fullName");
    }
    if (input.email !== undefined) {
      const email = input.email.trim().toLowerCase();
      const sealed = email ? this.cipher.encrypt(email) : null;
      if (sealed) {
        const clash = await this.prisma.user.findFirst({
          where: { email: sealed, id: { not: userId } },
          select: { id: true },
        });
        if (clash) throw conflict("این ایمیل قبلاً برای حساب دیگری ثبت شده است.");
      }
      data.email = sealed;
      fields.push("email");
    }
    const user = await this.prisma.user.update({ where: { id: userId }, data });
    this.audit.log({
      action: AuditAction.USER_PROFILE_UPDATED,
      actorId: user.id,
      actorName: user.fullName,
      entityType: "user",
      entityId: user.id,
      metadata: { fields },
      req,
    });
    return user;
  }

  // ---------- administration (RBAC enforced here AND by @RequirePermission) ----------
  async list(query: ListUsersQuery): Promise<Paged<UserListItem>> {
    const where: Prisma.UserWhereInput = {};
    if (query.role) where.role = query.role;
    if (query.status) where.status = query.status;
    if (query.q) {
      const q = query.q.trim();
      const conditions: Prisma.UserWhereInput[] = [{ fullName: { contains: q, mode: "insensitive" } }];
      // exact matches on sealed columns (search terms are sealed with the same key)
      const phone = normalizePhone(q);
      if (phone) conditions.push({ phone: this.cipher.encrypt(phone) });
      if (/^[\w.+-]+@[\w.-]+\.\w+$/.test(q)) conditions.push({ email: this.cipher.encrypt(q.toLowerCase()) });
      where.OR = conditions;
    }
    const { skip, take } = { skip: (query.page - 1) * query.pageSize, take: query.pageSize };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({ where, skip, take, orderBy: [{ createdAt: "desc" }, { id: "asc" }] }),
    ]);
    return paged(
      rows.map((u) => this.toListItem(u)),
      pageMeta(total, query.page, query.pageSize),
    );
  }

  async detail(id: string): Promise<UserListItem & { lockedUntil: string | null; failedLoginCount: number }> {
    const user = await this.getById(id);
    return {
      ...this.toListItem(user),
      lockedUntil: user.lockedUntil?.toISOString() ?? null,
      failedLoginCount: user.failedLoginCount,
    };
  }

  async changeStatus(
    actor: PrincipalUser,
    targetId: string,
    status: UserStatus,
    req: RequestInfo,
  ): Promise<User> {
    const target = await this.getById(targetId);
    this.assertCanTouch(actor, target, "وضعیت");
    if (target.id === actor.userId) throw invalid("نمی‌توانی وضعیت حساب خودت را تغییر دهی.");
    if (target.status === status) return target;
    const user = await this.prisma.user.update({ where: { id: target.id }, data: { status } });
    if (status === "SUSPENDED") await this.revokeSessions(target.id, "suspended");
    this.audit.log({
      action: AuditAction.USER_STATUS_CHANGED,
      actorId: actor.userId,
      actorName: actor.fullName,
      entityType: "user",
      entityId: target.id,
      metadata: { targetName: target.fullName, from: target.status, to: status },
      req,
    });
    return user;
  }

  async changeRole(actor: PrincipalUser, targetId: string, role: Role, req: RequestInfo): Promise<User> {
    const target = await this.getById(targetId);
    if (!canAssignRole(actor.role, role)) throw forbidden("نقش درخواستی خارج از اختیارات تو است.");
    this.assertCanTouch(actor, target, "نقش");
    if (target.id === actor.userId) throw invalid("نمی‌توانی نقش حساب خودت را تغییر دهی.");
    if (target.role === role) return target;
    const user = await this.prisma.user.update({ where: { id: target.id }, data: { role } });
    // sessions were issued for the previous role — all of them are revoked
    await this.revokeSessions(target.id, "role");
    this.audit.log({
      action: AuditAction.USER_ROLE_CHANGED,
      actorId: actor.userId,
      actorName: actor.fullName,
      entityType: "user",
      entityId: target.id,
      metadata: { targetName: target.fullName, from: target.role, to: role },
      req,
    });
    return user;
  }

  /** Staff recovery path when a phone/authenticator is lost: clears MFA, staff sessions end immediately. */
  async resetMfa(actor: PrincipalUser, targetId: string, req: RequestInfo): Promise<User> {
    const target = await this.getById(targetId);
    if (target.role === "STUDENT") throw invalid("احراز هویت دو مرحله‌ای فقط برای کارمندان است.");
    // resetting a second factor opens the account to whoever has the password: only for accounts
    // the actor could have created anyway (ADMIN → EDITOR; SUPER_ADMIN → anyone)
    if (actor.role !== "SUPER_ADMIN" && !canAssignRole(actor.role, target.role))
      throw new ApiError(
        ApiErrorCode.FORBIDDEN,
        "تغییر احراز هویت دو مرحله‌ای مدیران فقط توسط مدیر ارشد امکان‌پذیر است.",
      );
    this.assertCanTouch(actor, target, "احراز هویت دو مرحله‌ای");
    if (target.id === actor.userId)
      throw invalid("غیرفعال‌سازی احراز هویت دو مرحله‌ای برای حساب خودت مجاز نیست.");
    if (target.role === "SUPER_ADMIN") {
      const others = await this.prisma.user.count({
        where: { role: "SUPER_ADMIN", status: "ACTIVE", mfaEnabled: true, id: { not: target.id } },
      });
      if (others === 0) throw conflict("حداقل یک مدیر ارشد با احراز هویت دو مرحله‌ای باید فعال بماند.");
    }
    const user = await this.prisma.transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: target.id },
        data: { mfaEnabled: false, mfaSecretEnc: null, mfaPendingSecretEnc: null, mfaLastCounter: 0 },
      });
      await tx.mfaRecoveryCode.deleteMany({ where: { userId: target.id } });
      await tx.mfaChallenge.deleteMany({ where: { userId: target.id } });
      await tx.session.updateMany({
        where: { userId: target.id, kind: "STAFF", revokedAt: null },
        data: { revokedAt: new Date(), revokeReason: "mfa_reset" },
      });
      return updated;
    });
    this.audit.log({
      action: AuditAction.USER_MFA_RESET,
      actorId: actor.userId,
      actorName: actor.fullName,
      entityType: "user",
      entityId: target.id,
      metadata: { targetName: target.fullName },
      req,
    });
    return user;
  }

  /** SUPER_ADMIN accounts can only be touched by another SUPER_ADMIN. */
  private assertCanTouch(actor: PrincipalUser, target: User, what: string): void {
    if (target.role === "SUPER_ADMIN" && actor.role !== "SUPER_ADMIN") {
      throw new ApiError(
        ApiErrorCode.FORBIDDEN,
        `تغییر ${what} مدیر ارشد فقط توسط مدیر ارشد امکان‌پذیر است.`,
      );
    }
  }

  private revokeSessions(userId: string, reason: string): Promise<{ count: number }> {
    return this.prisma.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: reason.slice(0, 40) },
    });
  }

  /** Base URL of the web app for links in outgoing mail. */
  get webBaseUrl(): string {
    return this.config.env.PUBLIC_WEB_URL.replace(/\/+$/, "");
  }
}
