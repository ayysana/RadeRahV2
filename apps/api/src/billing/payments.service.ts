import { randomBytes } from "node:crypto";
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ApiErrorCode, hasPermission } from "@raderah/shared";
import type {
  PaymentConfigDto,
  PaymentCreateInput,
  PaymentDto,
  PaymentInitiatedDto,
  PaymentQuery,
  PaymentStatus,
} from "@raderah/shared";
import { AuditAction, AuditService } from "../audit/index.js";
import { NotificationsService, notifyQuietly, toman } from "../notifications/index.js";
import { AppConfigService } from "../config/index.js";
import { ApiError, conflict, forbidden, invalid, notFound, pageMeta, skipTake } from "../common/index.js";
import { PrismaService } from "../prisma/index.js";
import { RateLimitService } from "../ratelimit/index.js";
import { SettingsService } from "../settings/index.js";
import { FieldCipher } from "../crypto/index.js";
import type { AdminStatsDto } from "@raderah/shared";
import type { Payment, Prisma } from "../generated/prisma/client.js";
import type { PrincipalUser, RequestInfo } from "../auth/principal.js";
import {
  FakeGateway,
  IdpayProvider,
  PaymentGatewayProvider,
  ZarinpalProvider,
  toIranMobile,
  type GatewayName,
  type GatewayVerdict,
} from "./gateways.js";
import { InvoiceService } from "./invoices.service.js";
import { OrdersService, orderItems } from "./orders.service.js";
import { MAX_WALLET_BALANCE_TOMAN, WalletService } from "./wallet.service.js";

/** how often open payments are compared with the gateway (runs in every API instance) */
export const RECONCILE_INTERVAL_MS = 60_000;
/** a payment younger than this is left to its callback */
const RECONCILE_MIN_AGE_MS = 60_000;
/** after this the callback is not expected any more; we keep asking the gateway until it answers */
const RECONCILE_MAX_AGE_MS = 30 * 60_000;
/** how long a payment page may still be paid; an "unpaid" answer before this is not final */
export const PAYMENT_TTL_MS = 30 * 60_000;
const RECONCILE_BATCH = 25;
const INITIATE_PER_USER = { limit: 10, windowSec: 600 };
const CHECK_PER_USER = { limit: 30, windowSec: 600 };
const CALLBACK_PER_IP = { limit: 60, windowSec: 60 };
const SYSTEM_REQ: RequestInfo = { userAgent: "raderah-billing" };
const ZARINPAL_SANDBOX = "https://sandbox.zarinpal.com";

export const toPaymentDto = (p: Payment): PaymentDto => ({
  id: p.id,
  purpose: p.purpose,
  orderId: p.orderId,
  amountToman: p.amountToman,
  gateway: p.gateway,
  status: p.status,
  reference: p.reference,
  description: p.description,
  failureReason: p.failureReason,
  initiatedAt: p.initiatedAt.toISOString(),
  paidAt: p.paidAt?.toISOString() ?? null,
});

/**
 * Gateway payments. The flow never trusts anything but the gateway's verify call:
 *   1. `initiate`     — amount taken from OUR record (order total / validated top-up), request
 *                       sent to the gateway, authority stored.
 *   2. gateway redirect → `callback` — parameters only locate the payment; then we ask the
 *                       gateway ourselves (the amount we stored, never one from the URL).
 *   3. `settle`       — one transaction: payment PAID + wallet credit or order PAID + invoice.
 *   4. `reconcile`    — open payments are re-checked every minute, so a learner who closes the
 *                       tab before the redirect still gets what they paid for.
 */
@Injectable()
export class PaymentsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(PaymentsService.name);
  /** the active gateway — null means online payments are off on this deployment */
  readonly gateway: PaymentGatewayProvider | null = null;
  readonly fake: FakeGateway | null = null;
  /** public address of the SPA (also hosts /api): callbacks land on it, results redirect to it */
  readonly webUrl: string;
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(
    private readonly configSvc: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly wallet: WalletService,
    private readonly orders: OrdersService,
    private readonly invoices: InvoiceService,
    private readonly settings: SettingsService,
    private readonly rateLimit: RateLimitService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly cipher: FieldCipher,
  ) {
    const env = configSvc.env;
    this.webUrl = (
      env.PUBLIC_WEB_URL || (env.NODE_ENV === "production" ? "" : "http://127.0.0.1:3000")
    ).replace(/\/+$/, "");
    switch (env.PAYMENT_PROVIDER) {
      case "zarinpal":
        this.gateway = new ZarinpalProvider({
          merchantId: env.ZARINPAL_MERCHANT_ID,
          baseUrl:
            env.PAYMENT_SANDBOX && env.ZARINPAL_BASE_URL === "https://payment.zarinpal.com"
              ? ZARINPAL_SANDBOX
              : env.ZARINPAL_BASE_URL,
          timeoutMs: env.PAYMENT_TIMEOUT_MS,
        });
        break;
      case "idpay":
        this.gateway = new IdpayProvider({
          apiKey: env.IDPAY_API_KEY,
          baseUrl: env.IDPAY_BASE_URL,
          sandbox: env.PAYMENT_SANDBOX,
          timeoutMs: env.PAYMENT_TIMEOUT_MS,
        });
        break;
      case "fake":
        this.fake = new FakeGateway("zarinpal", this.webUrl);
        this.gateway = this.fake;
        break;
      default:
        this.gateway = null;
    }
  }

  onModuleInit(): void {
    // the reconciliation tick runs even with online payments OFF: it also owns order hygiene
    // (expirePending/deliverPending). With PAYMENT_PROVIDER=disabled no payments exist, so the
    // gateway loops below simply never find rows — but abandoned orders are still closed and
    // paid-but-undelivered orders are still repaired.
    this.timer = setInterval(() => void this.reconcile(), RECONCILE_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** What the client needs before showing a "pay" button (public, no secrets). */
  async config(): Promise<PaymentConfigDto> {
    const [minTopupToman, maxTopupToman, welcomeBonusToman] = await Promise.all([
      this.settings.get("PAYMENT_MIN_TOPUP_TOMAN"),
      this.settings.get("PAYMENT_MAX_TOPUP_TOMAN"),
      this.settings.get("WALLET_WELCOME_BONUS_TOMAN"),
    ]);
    return {
      provider: this.gateway?.name ?? null,
      sandbox: this.configSvc.env.PAYMENT_SANDBOX || this.gateway instanceof FakeGateway,
      minTopupToman,
      maxTopupToman,
      welcomeBonusToman,
    };
  }

  private gatewayFor(requested?: "zarinpal" | "idpay"): PaymentGatewayProvider {
    const gateway = this.gateway;
    if (!gateway) {
      throw new ApiError(
        ApiErrorCode.SERVICE_UNAVAILABLE,
        "پرداخت آنلاین فعلاً فعال نیست؛ با موجودی کیف پول پرداخت کن یا با پشتیبانی تماس بگیر.",
        {},
      );
    }
    // the fake gateway may impersonate either gateway so both callback shapes can be exercised
    if (this.fake && requested && this.fake.name !== requested) this.fake.name = requested;
    if (requested && gateway.name !== requested)
      throw invalid("این درگاه روی این سایت فعال نیست.", { details: { gateway: gateway.name } });
    return gateway;
  }

  /** The learner's mobile for the gateway's fraud checks (the column is sealed; unreadable → none). */
  private async learnerMobile(userId: string): Promise<string | undefined> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { phone: true } });
    if (!user?.phone) return undefined;
    try {
      return toIranMobile(this.cipher.decrypt(user.phone));
    } catch {
      return undefined;
    }
  }

  private callbackUrl(gateway: GatewayName): string {
    return `${this.webUrl}/api/v1/payments/callback/${gateway}`;
  }

  async initiate(
    actor: PrincipalUser,
    input: PaymentCreateInput,
    req: RequestInfo,
  ): Promise<PaymentInitiatedDto> {
    const gateway = this.gatewayFor(input.gateway);
    if (actor.role !== "STUDENT") throw forbidden("کیف پول و پرداخت فقط برای حساب دانش‌آموزی است.");
    const limit = await this.rateLimit.consume(
      `pay:init:${actor.userId}`,
      INITIATE_PER_USER.limit,
      INITIATE_PER_USER.windowSec,
    );
    if (!limit.allowed) {
      throw new ApiError(
        ApiErrorCode.RATE_LIMITED,
        "درخواست‌های پرداخت بیش از حد مجاز است؛ کمی بعد دوباره تلاش کن.",
        {
          details: { retryAfterSeconds: limit.retryAfterSeconds },
        },
      );
    }
    // ── the amount is always OURS, never a value from the request for orders ──
    let amountToman: number;
    let orderId: string | null = null;
    let description: string;
    if (input.purpose === "WALLET_TOPUP") {
      const [min, max] = await Promise.all([
        this.settings.get("PAYMENT_MIN_TOPUP_TOMAN"),
        this.settings.get("PAYMENT_MAX_TOPUP_TOMAN"),
      ]);
      if (input.amountToman < min || input.amountToman > max) {
        throw invalid(
          `مبلغ شارژ باید بین ${min.toLocaleString("en-US")} و ${max.toLocaleString("en-US")} تومان باشد.`,
          { details: { min, max } },
        );
      }
      amountToman = input.amountToman;
      description = `افزایش اعتبار کیف پول (${amountToman.toLocaleString("en-US")} تومان)`;
    } else {
      const order = await this.prisma.order.findUnique({ where: { id: input.orderId } });
      if (!order || order.userId !== actor.userId) throw notFound("سفارش");
      if (order.status === "PAID") throw conflict("این سفارش قبلاً پرداخت شده است.");
      if (order.status !== "PENDING" || order.expiresAt < new Date())
        throw new ApiError(ApiErrorCode.GONE, "این سفارش منقضی شده است؛ دوباره سفارش بده.");
      amountToman = order.totalToman;
      orderId = order.id;
      description = `خرید: ${orderItems(order.items)
        .map((i) => i.title)
        .join("، ")}`;
    }

    if (input.purpose === "WALLET_TOPUP") {
      // the balance column is a 32-bit integer: refuse a top-up that could not be stored
      const wallet = await this.prisma.wallet.findUnique({ where: { userId: actor.userId } });
      if ((wallet?.balanceToman ?? 0) + amountToman > MAX_WALLET_BALANCE_TOMAN)
        throw invalid("این مبلغ از سقف موجودی کیف پول بیشتر است؛ مبلغ کمتری وارد کن.", {
          details: { maxToman: MAX_WALLET_BALANCE_TOMAN },
        });
    }
    // An order has one open payment at a time: asking again for the same gateway re-opens the
    // existing row (a fresh gateway reference) instead of piling up payable pages
    const open =
      orderId
        ? await this.prisma.payment.findFirst({
            where: {
              orderId,
              userId: actor.userId,
              status: "PENDING",
              gateway: gateway.name.toUpperCase() as Payment["gateway"],
              initiatedAt: { gte: new Date(Date.now() - PAYMENT_TTL_MS) },
            },
            orderBy: { initiatedAt: "desc" },
          })
        : null;
    const payment =
      open ??
      (await this.prisma.payment.create({
        data: {
          userId: actor.userId,
          purpose: input.purpose,
          orderId,
          amountToman,
          gateway: gateway.name.toUpperCase() as Payment["gateway"],
          gatewayOrderId: `RR-${randomBytes(8).toString("hex").toUpperCase()}`,
          description: description.slice(0, 255),
        },
      }));
    const phone = await this.learnerMobile(actor.userId);
    const result = await gateway.request({
      amountToman,
      callbackUrl: this.callbackUrl(gateway.name),
      description,
      gatewayOrderId: payment.gatewayOrderId,
      phone,
    });
    if (!result.ok) {
      // the gateway never opened a payment: nothing to verify later, the learner can simply retry
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: { status: "FAILED", finishedAt: new Date(), failureReason: result.error.slice(0, 200) },
      });
      this.audit.log({
        action: AuditAction.PAYMENT_INITIATED,
        actorId: actor.userId,
        actorName: actor.fullName,
        entityType: "payment",
        entityId: payment.id,
        metadata: {
          gateway: gateway.name,
          amountToman,
          purpose: payment.purpose,
          accepted: false,
          reason: result.error,
        },
        req,
      });
      this.log.warn(`payment ${payment.id}: ${gateway.name} refused the request — ${result.error}`);
      throw new ApiError(
        ApiErrorCode.SERVICE_UNAVAILABLE,
        "درگاه پرداخت درخواست را نپذیرفت؛ کمی بعد دوباره تلاش کن.",
        {
          details: { reason: result.error },
        },
      );
    }
    const saved = await this.prisma.payment.update({
      where: { id: payment.id },
      data: { authority: result.authority },
    });
    this.audit.log({
      action: AuditAction.PAYMENT_INITIATED,
      actorId: actor.userId,
      actorName: actor.fullName,
      entityType: "payment",
      entityId: payment.id,
      metadata: { gateway: gateway.name, amountToman, purpose: payment.purpose, accepted: true },
      req,
    });
    return { payment: toPaymentDto(saved), payUrl: result.payUrl };
  }

  /**
   * The gateway redirects here after the bank page. The query string only *finds* the payment —
   * `Status=OK` and friends prove nothing — and we then ask the gateway ourselves.
   */
  async handleCallback(
    gatewayName: string,
    query: Record<string, string>,
    req: RequestInfo,
  ): Promise<string> {
    const result = (p: string, error = ""): string =>
      `${this.webUrl}/#/pay/result?${error ? `error=${encodeURIComponent(error)}` : `p=${encodeURIComponent(p)}`}`;
    const limit = await this.rateLimit.consume(
      `pay:cb:${req.ip ?? "unknown"}`,
      CALLBACK_PER_IP.limit,
      CALLBACK_PER_IP.windowSec,
    );
    if (!limit.allowed)
      throw new ApiError(ApiErrorCode.RATE_LIMITED, "درخواست‌های بازگشت از درگاه بیش از حد مجاز است.", {
        details: { retryAfterSeconds: limit.retryAfterSeconds },
      });
    try {
      this.gatewayFor(gatewayName as "zarinpal" | "idpay");
    } catch {
      return result("", "gateway"); // no (other) gateway is active here
    }
    const authority = gatewayName === "zarinpal" ? query.Authority : query.id;
    if (!authority || authority.length > 120) return result("", "notfound");
    const payment = await this.prisma.payment.findUnique({ where: { authority } });
    // the gateway also echoes our own reference: both must match the stored payment
    if (
      !payment ||
      payment.gateway.toLowerCase() !== gatewayName ||
      (gatewayName === "idpay" && query.order_id !== payment.gatewayOrderId)
    ) {
      this.log.warn(`callback for an unknown ${gatewayName} payment was refused`);
      return result("", "notfound");
    }
    await this.verifyAndSettle(payment, "callback", req);
    return result(payment.id);
  }

  /** Staff may look at other users' payments only with `finance.manage` (a check costs a gateway call). */
  private mayCheckOther(actor: PrincipalUser): boolean {
    return actor.role !== "STUDENT" && hasPermission(actor.role, "finance.manage");
  }

  /**
   * Learner ("بررسی وضعیت") or staff: asks the gateway now. Open payments are checked, and a
   * payment the gateway closed earlier is re-checked — it may have been paid since.
   */
  async check(actor: PrincipalUser, paymentId: string, req: RequestInfo): Promise<PaymentDto> {
    const payment = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!payment || (payment.userId !== actor.userId && !this.mayCheckOther(actor)))
      throw notFound("پرداخت");
    if (!(payment.status === "PENDING" || payment.status === "FAILED") || !payment.authority || !this.gateway)
      return toPaymentDto(payment);
    const limit = await this.rateLimit.consume(
      `pay:check:${actor.userId}`,
      CHECK_PER_USER.limit,
      CHECK_PER_USER.windowSec,
    );
    if (!limit.allowed) {
      throw new ApiError(ApiErrorCode.RATE_LIMITED, "بررسی وضعیت را کمی بعد دوباره انجام بده.", {
        details: { retryAfterSeconds: limit.retryAfterSeconds },
      });
    }
    await this.verifyAndSettle(payment, "check", req);
    return toPaymentDto(await this.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } }));
  }

  /** Owner, or staff with `finance.read` (editors and other roles get a 404 like strangers). */
  async get(actor: PrincipalUser, paymentId: string): Promise<PaymentDto> {
    const payment = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    const finance =
      actor.role !== "STUDENT" && hasPermission(actor.role, "finance.read");
    if (!payment || (payment.userId !== actor.userId && !finance)) throw notFound("پرداخت");
    // a payment that was verified but whose order was not fully delivered (process stopped in between)
    if (payment.status === "PAID" && payment.orderId) {
      const order = await this.prisma.order.findUnique({ where: { id: payment.orderId } });
      if (order) await this.orders.deliver(order);
    }
    return toPaymentDto(payment);
  }

  async listMine(
    userId: string,
    page: number,
    pageSize: number,
  ): Promise<{ items: PaymentDto[]; meta: ReturnType<typeof pageMeta> }> {
    const { skip, take } = skipTake(page, pageSize);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.payment.count({ where: { userId } }),
      this.prisma.payment.findMany({ where: { userId }, orderBy: { initiatedAt: "desc" }, skip, take }),
    ]);
    return { items: rows.map(toPaymentDto), meta: pageMeta(total, page, pageSize) };
  }

  private async verifyAndSettle(
    payment: Payment,
    source: "callback" | "check" | "reconcile",
    req: RequestInfo,
  ): Promise<void> {
    if (!this.gateway || !payment.authority) return;
    if (payment.status !== "PENDING" && !(payment.status === "FAILED" && source !== "reconcile")) return;
    const verdict = await this.gateway
      .verify({
        amountToman: payment.amountToman,
        authority: payment.authority,
        gatewayOrderId: payment.gatewayOrderId,
      })
      .catch((e: unknown): GatewayVerdict => ({ outcome: "ERROR", detail: (e as Error).message }));
    await this.settle(payment.id, verdict, source, req);
  }

  /**
   * Applies the gateway's verdict. Idempotent under concurrency (row lock + status re-check):
   * a second callback, a reconcile tick and a manual check can never credit twice.
   */
  async settle(
    paymentId: string,
    verdict: GatewayVerdict,
    source: "callback" | "check" | "reconcile",
    req: RequestInfo,
  ): Promise<PaymentStatus> {
    const payment = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!payment) throw notFound("پرداخت");
    if (payment.status === "PAID" && payment.orderId) {
      const order = await this.prisma.order.findUnique({ where: { id: payment.orderId } });
      // a payment that was verified but whose order was not fully delivered (process stopped in between);
      // `deliver` only acts on PAID orders — a refunded order never re-opens here
      if (order) await this.orders.deliver(order);
    }
    const paid = verdict.outcome === "PAID" || verdict.outcome === "ALREADY_VERIFIED";
    // A payment the gateway reported as unpaid may still be paid later on its page: the callback
    // and a status check may reopen a FAILED row — but only with a *verified* payment, and the
    // reconciliation loop never does (it cannot know the learner came back).
    const reopenable = payment.status === "FAILED" && paid && source !== "reconcile";
    if (payment.status !== "PENDING" && !reopenable) return payment.status;
    if (verdict.outcome === "ERROR") {
      this.log.warn(`payment ${paymentId}: gateway verdict not conclusive (${source}) — ${verdict.detail}`);
      return payment.status;
    }
    if (verdict.outcome === "PENDING") {
      this.log.log(`payment ${paymentId}: gateway says not final yet — ${verdict.detail}`);
      return payment.status;
    }
    if (
      verdict.outcome === "UNPAID" &&
      source !== "callback" &&
      Date.now() - payment.initiatedAt.getTime() < PAYMENT_TTL_MS
    ) {
      // The learner may simply still be on the gateway page: "not paid yet" is only final once
      // the payment window has closed (or when the gateway page itself says the learner cancelled).
      this.log.log(`payment ${paymentId}: not paid yet (${source}); stays open until the payment window closes`);
      return payment.status;
    }
    const buyer = await this.buyer(payment.userId);
    const now = new Date();
    const reason = verdict.outcome === "UNPAID" ? verdict.detail : "";
    const reference = paid ? verdict.reference : "";
    const outcome = await this.prisma.transaction(async (tx) => {
      const locked = (
        await tx.$queryRaw<Payment[]>`SELECT * FROM "payments" WHERE "id" = ${paymentId} FOR UPDATE`
      )[0]!;
      if (locked.status === "PAID") return { result: "already" as const, credit: false };
      if (locked.status !== "PENDING" && !(locked.status === "FAILED" && paid))
        return { result: "closed" as const, credit: false };
      if (!paid) {
        await tx.payment.update({
          where: { id: paymentId },
          data: { status: "FAILED", finishedAt: now, failureReason: reason.slice(0, 200) },
        });
        return { result: "failed" as const, credit: false };
      }
      await tx.payment.update({
        where: { id: paymentId },
        data: {
          status: "PAID",
          reference: reference.slice(0, 120),
          paidAt: now,
          verifiedAt: now,
          finishedAt: now,
          failureReason: null,
        },
      });
      if (locked.purpose === "WALLET_TOPUP") {
        const wallet = await this.wallet.lock(tx, locked.userId);
        await this.wallet.apply(tx, wallet, {
          kind: "TOPUP",
          amountToman: locked.amountToman,
          paymentId: locked.id,
          description: "افزایش اعتبار کیف پول",
        });
        await this.invoices.issue(tx, {
          kind: "TOPUP",
          userId: locked.userId,
          amountToman: locked.amountToman,
          paymentId: locked.id,
          buyerName: buyer.name,
          buyerPhoneEnc: buyer.phoneEnc,
        });
        return { result: "paid" as const, credit: false };
      }
      if (locked.orderId) {
        const marked = await this.orders.markPaidInTx(
          tx,
          locked.orderId,
          locked.gateway,
          now,
          buyer,
          locked.id,
        );
        if (marked && "creditToman" in marked) {
          // the gateway verified a payment for an order that was already settled (a second
          // payment page, a stale tab, a different gateway): the money goes back to the wallet,
          // accounted for by its own TOPUP invoice — never silently kept
          const wallet = await this.wallet.lock(tx, locked.userId);
          await this.wallet.apply(tx, wallet, {
            kind: "TOPUP",
            amountToman: locked.amountToman,
            paymentId: locked.id,
            description: "برگشت پرداخت اضافهٔ سفارش به کیف پول",
          });
          await this.invoices.issue(tx, {
            kind: "TOPUP",
            userId: locked.userId,
            amountToman: locked.amountToman,
            paymentId: locked.id,
            buyerName: buyer.name,
            buyerPhoneEnc: buyer.phoneEnc,
          });
          return { result: "paid" as const, credit: true };
        }
      }
      return { result: "paid" as const, credit: false };
    });

    if (outcome.result === "paid") {
      if (verdict.outcome === "ALREADY_VERIFIED") {
        // the gateway verified earlier (e.g. our first settle did not commit) — completed now
        this.log.warn(`payment ${paymentId}: gateway reported an earlier verification; completed locally`);
      }
      if (payment.status === "FAILED")
        this.log.warn(`payment ${paymentId}: reopened on a verified payment (${source})`);
      this.audit.log({
        action: AuditAction.PAYMENT_PAID,
        entityId: paymentId,
        entityType: "payment",
        actorId: payment.userId,
        metadata: {
          gateway: payment.gateway,
          amountToman: payment.amountToman,
          purpose: payment.purpose,
          orderId: payment.orderId,
          via: source,
          again: verdict.outcome === "ALREADY_VERIFIED",
          reopened: payment.status === "FAILED",
          creditedToWallet: outcome.credit,
        },
        req,
      });
      if (outcome.credit) {
        await notifyQuietly(this.notifications, this.log, "overpayment returned", payment.userId, {
          kind: "REFUND",
          title: "پرداخت اضافی شما به کیف پول برگشت داده شد",
          body: `${toman(payment.amountToman)} تومان پرداخت شد اما سفارش قبلاً تسویه شده بود؛ این مبلغ به موجودی کیف پول شما اضافه شد.`,
          link: "/dashboard",
        });
      } else if (payment.orderId) {
        const order = await this.prisma.order.findUnique({ where: { id: payment.orderId } });
        // a purchase is announced once it is delivered ("order ready"); a top-up is announced here
        if (order && (await this.orders.deliver(order))) await this.orders.notifyDelivered(order, true);
      } else {
        await notifyQuietly(this.notifications, this.log, "payment paid", payment.userId, {
          kind: "PAYMENT_PAID",
          title: "کیف پول شما شارژ شد",
          body: `${toman(payment.amountToman)} تومان به موجودی کیف پول اضافه شد. صورت‌حساب در بخش «صورت‌حساب‌ها» قابل مشاهده است.`,
          link: "/dashboard",
        });
      }
    } else if (outcome.result === "failed") {
      this.audit.log({
        action: AuditAction.PAYMENT_FAILED,
        entityId: paymentId,
        entityType: "payment",
        actorId: payment.userId,
        metadata: {
          gateway: payment.gateway,
          amountToman: payment.amountToman,
          reason,
          via: source,
        },
        req,
      });
    }
    if (outcome.result === "already") return "PAID";
    if (outcome.result !== "paid" && outcome.result !== "failed")
      return (await this.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } })).status;
    return outcome.result === "paid"
      ? "PAID"
      : (await this.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } })).status;
  }

  async findByAuthority(authority: string): Promise<Payment | null> {
    return this.prisma.payment.findUnique({ where: { authority } });
  }

  private async buyer(userId: string): Promise<{ name: string; phoneEnc: string | null }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { fullName: true, phone: true },
    });
    if (!user) throw notFound("حساب");
    return { name: user.fullName, phoneEnc: user.phone };
  }

  /**
   * Open payments are re-verified with the gateway; this also covers learners who never returned.
   * Order hygiene (expirePending/deliverPending) runs on every tick — also when online payments
   * are disabled on this deployment (there are simply no payment rows to re-verify then).
   */
  async reconcile(): Promise<{ checked: number }> {
    if (this.ticking) return { checked: 0 };
    this.ticking = true;
    try {
      let checked = 0;
      if (this.gateway) {
        const now = Date.now();
        const open = await this.prisma.payment.findMany({
          where: {
            status: "PENDING",
            authority: { not: null },
            initiatedAt: {
              gte: new Date(now - RECONCILE_MAX_AGE_MS),
              lte: new Date(now - RECONCILE_MIN_AGE_MS),
            },
          },
          orderBy: { initiatedAt: "asc" },
          take: RECONCILE_BATCH,
        });
        for (const payment of open) {
          try {
            await this.verifyAndSettle(payment, "reconcile", SYSTEM_REQ);
          } catch (e) {
            this.log.warn(`reconcile: payment ${payment.id} — ${(e as Error).message}`);
          }
        }
        // open payments past their window: one last verification, then the gateway's answer is final
        const stale = await this.prisma.payment.findMany({
          where: {
            status: "PENDING",
            authority: { not: null },
            initiatedAt: { lt: new Date(now - PAYMENT_TTL_MS) },
          },
          orderBy: { initiatedAt: "asc" },
          take: RECONCILE_BATCH,
        });
        for (const payment of stale) {
          try {
            await this.verifyAndSettle(payment, "reconcile", SYSTEM_REQ);
          } catch (e) {
            this.log.warn(`reconcile: stale payment ${payment.id} — ${(e as Error).message}`);
          }
        }
        checked = open.length;
      }
      const expiredOrders = await this.orders.expirePending();
      const delivered = await this.orders.deliverPending();
      if (expiredOrders || delivered)
        this.log.log(`reconcile: ${expiredOrders} expired orders closed, ${delivered} paid orders delivered`);
      return { checked };
    } catch (e) {
      this.log.error(`reconcile tick failed: ${(e as Error).message}`);
      return { checked: 0 };
    } finally {
      this.ticking = false;
    }
  }

  // ---------- administration ----------

  /** Aggregate counts for the admin overview (read-only; no personal data). */
  async stats(): Promise<AdminStatsDto> {
    const [
      users,
      suspended,
      staff,
      published,
      draft,
      archived,
      active,
      completed,
      cancelled,
      pendingReviews,
      paidOrders,
      revenue,
      pendingPayments,
      wallets,
      invoices,
      files,
      articlesPublished,
      articlesDraft,
      newMessages,
      failedMail,
    ] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.user.count({ where: { status: "SUSPENDED" } }),
      this.prisma.user.count({ where: { role: { not: "STUDENT" } } }),
      this.prisma.course.count({ where: { status: "PUBLISHED" } }),
      this.prisma.course.count({ where: { status: "DRAFT" } }),
      this.prisma.course.count({ where: { status: "ARCHIVED" } }),
      this.prisma.enrollment.count({ where: { status: "ACTIVE" } }),
      this.prisma.enrollment.count({ where: { status: "COMPLETED" } }),
      this.prisma.enrollment.count({ where: { status: "CANCELLED" } }),
      this.prisma.review.count({ where: { status: "PENDING" } }),
      this.prisma.order.count({ where: { status: "PAID" } }),
      this.prisma.order.aggregate({ where: { status: "PAID" }, _sum: { totalToman: true } }),
      this.prisma.payment.count({ where: { status: "PENDING" } }),
      this.prisma.wallet.aggregate({ _sum: { balanceToman: true } }),
      this.prisma.invoice.count(),
      this.prisma.storedFile.count(),
      this.prisma.article.count({ where: { status: "PUBLISHED" } }),
      this.prisma.article.count({ where: { status: "DRAFT" } }),
      this.prisma.contactMessage.count({ where: { status: "NEW" } }),
      this.prisma.mailLog.count({ where: { status: "FAILED" } }),
    ]);
    return {
      users: { total: users, active: users - suspended, suspended, staff },
      courses: { published, draft, archived },
      enrolments: { active, completed, cancelled },
      reviews: { pending: pendingReviews },
      finance: {
        paidOrders,
        revenueToman: revenue._sum.totalToman ?? 0,
        pendingPayments,
        walletBalancesToman: wallets._sum.balanceToman ?? 0,
        invoices,
      },
      content: { files, articlesPublished, articlesDraft },
      messages: { new: newMessages },
      mail: { failed: failedMail },
    };
  }

  /** display names for a set of user ids (one query) */
  async userNames(ids: string[]): Promise<Map<string, string>> {
    const rows = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, fullName: true },
    });
    return new Map(rows.map((u) => [u.id, u.fullName]));
  }

  async list(query: PaymentQuery): Promise<{
    items: Array<PaymentDto & { userId: string; userName: string }>;
    meta: ReturnType<typeof pageMeta>;
  }> {
    const where: Prisma.PaymentWhereInput = {};
    if (query.status) where.status = query.status;
    if (query.gateway) where.gateway = query.gateway;
    const { skip, take } = skipTake(query.page, query.pageSize);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.payment.count({ where }),
      this.prisma.payment.findMany({ where, orderBy: { initiatedAt: "desc" }, skip, take }),
    ]);
    const names = await this.userNames(rows.map((p) => p.userId));
    return {
      items: rows.map((p) => ({
        ...toPaymentDto(p),
        userId: p.userId,
        userName: names.get(p.userId) ?? "—",
      })),
      meta: pageMeta(total, query.page, query.pageSize),
    };
  }

  /** Staff: force a verification with the gateway right now (same path as the learner's check). */
  async adminCheck(paymentId: string, actor: PrincipalUser, req: RequestInfo): Promise<PaymentDto> {
    return this.check(actor, paymentId, req); // staff pass the owner check in `check`
  }
}
