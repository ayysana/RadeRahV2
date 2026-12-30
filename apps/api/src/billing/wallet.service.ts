import { Injectable, Logger } from "@nestjs/common";
import { ApiErrorCode } from "@raderah/shared";
import { ApiError, notFound } from "../common/index.js";
import type { WalletDto, WalletTransactionDto, WalletTxnKind } from "@raderah/shared";
import { AuditAction, AuditService } from "../audit/index.js";
import { NotificationsService, notifyQuietly, toman } from "../notifications/index.js";
import { PrismaService, type TransactionClient } from "../prisma/index.js";
import { SettingsService } from "../settings/index.js";
import type { Wallet } from "../generated/prisma/client.js";
import type { PrincipalUser, RequestInfo } from "../auth/principal.js";

/** ledger entry applied inside a transaction while the wallet row is locked */
export interface LedgerEntry {
  kind: WalletTxnKind;
  /** signed toman: positive = credit, negative = debit */
  amountToman: number;
  orderId?: string | null;
  paymentId?: string | null;
  description: string;
  createdBy?: string | null;
}

const RECENT_LIMIT = 20;
/** `balanceToman` is a 32-bit integer: a credit that could not be stored is refused before it is written */
export const MAX_WALLET_BALANCE_TOMAN = 2_000_000_000;

export const toTxnDto = (t: {
  id: string;
  kind: WalletTxnKind;
  amountToman: number;
  balanceAfterToman: number;
  description: string;
  orderId: string | null;
  paymentId: string | null;
  createdAt: Date;
}): WalletTransactionDto => ({
  id: t.id,
  kind: t.kind,
  amountToman: t.amountToman,
  balanceAfterToman: t.balanceAfterToman,
  description: t.description,
  orderId: t.orderId,
  paymentId: t.paymentId,
  createdAt: t.createdAt.toISOString(),
});

/**
 * Student wallet. The balance is a cache of the ledger: every change is one `wallet_transactions`
 * row written in the same transaction as the balance update, under a `FOR UPDATE` row lock, so the
 * balance can never go below zero and every toman is accountable.
 */
@Injectable()
export class WalletService {
  private readonly log = new Logger(WalletService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Makes sure the wallet row exists, then locks it for the rest of the caller's transaction. */
  async lock(tx: TransactionClient, userId: string): Promise<Wallet> {
    await tx.wallet.upsert({ where: { userId }, update: {}, create: { userId } });
    const rows = await tx.$queryRaw<Wallet[]>`SELECT * FROM "wallets" WHERE "userId" = ${userId} FOR UPDATE`;
    return rows[0]!;
  }

  /** Writes the ledger row and moves the balance; refuses a debit that would overdraw. */
  async apply(tx: TransactionClient, wallet: Wallet, entry: LedgerEntry) {
    if (!Number.isInteger(entry.amountToman) || entry.amountToman === 0) {
      throw new ApiError(ApiErrorCode.VALIDATION_FAILED, "مبلغ تراکنش باید عدد صحیح غیرصفر باشد.", {});
    }
    const balanceAfterToman = wallet.balanceToman + entry.amountToman;
    if (balanceAfterToman > MAX_WALLET_BALANCE_TOMAN) {
      throw new ApiError(ApiErrorCode.VALIDATION_FAILED, "این مبلغ از سقف موجودی کیف پول بیشتر است.", {
        details: { maxToman: MAX_WALLET_BALANCE_TOMAN },
      });
    }
    if (balanceAfterToman < 0) {
      throw new ApiError(ApiErrorCode.PAYMENT_REQUIRED, "موجودی کیف پول برای این پرداخت کافی نیست.", {
        details: { balanceToman: wallet.balanceToman, shortfallToman: -balanceAfterToman },
      });
    }
    const [, txn] = await Promise.all([
      tx.wallet.update({ where: { id: wallet.id }, data: { balanceToman: balanceAfterToman } }),
      tx.walletTransaction.create({
        data: {
          walletId: wallet.id,
          userId: wallet.userId,
          kind: entry.kind,
          amountToman: entry.amountToman,
          balanceAfterToman,
          orderId: entry.orderId ?? null,
          paymentId: entry.paymentId ?? null,
          description: entry.description.slice(0, 200),
          createdBy: entry.createdBy ?? null,
        },
      }),
    ]);
    return txn;
  }

  /**
   * The welcome bonus — exactly once per account (partial unique index), whatever the current
   * setting is at the time. Safe to call repeatedly; returns true when it was granted now.
   */
  async grantWelcomeBonus(userId: string): Promise<boolean> {
    const amount = await this.settings.get("WALLET_WELCOME_BONUS_TOMAN");
    if (!amount) {
      await this.prisma.wallet.upsert({ where: { userId }, update: {}, create: { userId } });
      return false;
    }
    const granted = await this.prisma.transaction(async (tx) => {
      const wallet = await this.lock(tx, userId);
      const already = await tx.walletTransaction.findFirst({
        where: { userId, kind: "WELCOME_BONUS" },
        select: { id: true },
      });
      if (already) return false;
      await this.apply(tx, wallet, {
        kind: "WELCOME_BONUS",
        amountToman: amount,
        description: "هدیهٔ خوش‌آمدگویی",
      });
      return true;
    });
    if (granted)
      await notifyQuietly(this.notifications, this.log, "welcome bonus", userId, {
        kind: "WELCOME_BONUS",
        title: "هدیهٔ خوش‌آمدگویی به کیف پول اضافه شد",
        body: `${toman(amount)} تومان به کیف پول شما اضافه شد؛ هنگام خرید دوره می‌توانی از آن استفاده کنی.`,
        link: "/dashboard",
      });
    return granted;
  }

  /** Opens the wallet page: existing accounts (also those created before Phase 5) get their bonus here. */
  async walletOf(userId: string): Promise<WalletDto> {
    await this.grantWelcomeBonus(userId);
    const wallet = await this.prisma.wallet.findUniqueOrThrow({ where: { userId } });
    const recent = await this.prisma.walletTransaction.findMany({
      where: { walletId: wallet.id },
      orderBy: { createdAt: "desc" },
      take: RECENT_LIMIT,
    });
    return {
      balanceToman: wallet.balanceToman,
      updatedAt: wallet.updatedAt.toISOString(),
      recent: recent.map(toTxnDto),
    };
  }

  async history(
    userId: string,
    page: number,
    pageSize: number,
  ): Promise<{ items: WalletTransactionDto[]; total: number }> {
    const where = { userId };
    const [total, rows] = await Promise.all([
      this.prisma.walletTransaction.count({ where }),
      this.prisma.walletTransaction.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items: rows.map(toTxnDto), total };
  }

  /** Staff: manual credit (positive) or debit (negative) — audited, never silent. */
  async adjust(
    targetUserId: string,
    deltaToman: number,
    reason: string,
    actor: PrincipalUser,
    req: RequestInfo,
  ): Promise<WalletDto> {
    if (!Number.isInteger(deltaToman) || deltaToman === 0) {
      throw new ApiError(ApiErrorCode.VALIDATION_FAILED, "مبلغ تنظیم باید عدد صحیح غیرصفر باشد.", {});
    }
    const target = await this.prisma.user.findUnique({ where: { id: targetUserId }, select: { role: true } });
    if (!target || target.role !== "STUDENT") throw notFound("حساب دانش‌آموزی");
    const txn = await this.prisma.transaction(async (tx) => {
      const wallet = await this.lock(tx, targetUserId);
      return this.apply(tx, wallet, {
        kind: "ADJUSTMENT",
        amountToman: deltaToman,
        description: reason,
        createdBy: actor.userId,
      });
    });
    this.audit.log({
      action: AuditAction.WALLET_ADJUSTED,
      actorId: actor.userId,
      actorName: actor.fullName,
      entityType: "wallet",
      entityId: targetUserId,
      metadata: { deltaToman, balanceAfterToman: txn.balanceAfterToman, transactionId: txn.id, reason },
      req,
    });
    return this.walletOf(targetUserId);
  }

  /** Called right after a new student account is created so the first visit already shows the bonus. */
  async onStudentCreated(userId: string): Promise<void> {
    try {
      await this.grantWelcomeBonus(userId);
    } catch (e) {
      // never blocks sign-up: the bonus is granted the first time the wallet is opened
      this.log.warn(`welcome bonus not granted for user ${userId}: ${(e as Error)?.message ?? e}`);
    }
  }
}
