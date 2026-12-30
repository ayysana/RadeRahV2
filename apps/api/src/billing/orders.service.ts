import { Injectable, Logger } from "@nestjs/common";
import { ApiErrorCode } from "@raderah/shared";
import type { OrderDto, OrderItemDto, OrderQuery, OrderRefundInput } from "@raderah/shared";
import { AuditAction, AuditService } from "../audit/index.js";
import { NotificationsService, notifyQuietly, toman } from "../notifications/index.js";
import { ApiError, conflict, invalid, notFound, pageMeta, skipTake } from "../common/index.js";
import { PrismaService, type TransactionClient } from "../prisma/index.js";
import type { Order, Prisma } from "../generated/prisma/client.js";
import { LearningService } from "../learning/index.js";
import { InvoiceService } from "./invoices.service.js";
import { WalletService } from "./wallet.service.js";
import type { PrincipalUser, RequestInfo } from "../auth/principal.js";

/** an unpaid order can still be paid for this long */
export const ORDER_TTL_MINUTES = 30;
const SYSTEM_REQ: RequestInfo = { userAgent: "raderah-billing" };

export const orderItems = (items: unknown): OrderItemDto[] =>
  Array.isArray(items) ? (items.filter((i) => i && typeof i === "object") as OrderItemDto[]) : [];

export const toOrderDto = (o: Order): OrderDto => ({
  id: o.id,
  status: o.status,
  totalToman: o.totalToman,
  items: orderItems(o.items),
  paidWith: o.paidWith,
  paidAt: o.paidAt?.toISOString() ?? null,
  expiresAt: o.expiresAt.toISOString(),
  createdAt: o.createdAt.toISOString(),
});

/**
 * Orders = a priced basket whose prices are frozen at creation. An order becomes PAID in exactly
 * two ways — with the wallet balance (here) or through a gateway payment verified by
 * `PaymentsService` — and every paid order is delivered by enrolling the learner.
 */
@Injectable()
export class OrdersService {
  private readonly log = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly wallet: WalletService,
    private readonly invoices: InvoiceService,
    private readonly learning: LearningService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  private async buyer(userId: string): Promise<{ name: string; phoneEnc: string | null }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { fullName: true, phone: true },
    });
    if (!user) throw notFound("حساب");
    return { name: user.fullName, phoneEnc: user.phone };
  }

  /** Priced, published courses only; courses already owned are left out of the basket. */
  async create(
    userId: string,
    courseIds: string[],
    actor: PrincipalUser,
    req: RequestInfo,
  ): Promise<{ order: OrderDto; reused: boolean }> {
    const ids = [...new Set(courseIds)];
    const courses = await this.prisma.course.findMany({
      where: { id: { in: ids } },
      include: { category: { select: { isActive: true } }, major: { select: { isActive: true } } },
    });
    if (courses.length !== ids.length) throw notFound("دوره");
    const enrolled = await this.prisma.enrollment.findMany({
      where: { userId, courseId: { in: ids }, status: { in: ["ACTIVE", "COMPLETED"] } },
      select: { courseId: true },
    });
    const owned = new Set(enrolled.map((e) => e.courseId));
    const items: OrderItemDto[] = [];
    for (const id of ids) {
      const course = courses.find((c) => c.id === id)!;
      if (course.price <= 0)
        throw invalid("دورهٔ رایگان را از صفحهٔ خودش مستقیم ثبت‌نام کن.", { details: { courseId: id } });
      if (course.status !== "PUBLISHED" || !course.category.isActive || !course.major.isActive) {
        throw conflict("این دوره فعلاً قابل خرید نیست.", { details: { courseId: id } });
      }
      if (!owned.has(id)) items.push({ courseId: id, title: course.title, priceToman: course.price });
    }
    if (items.length === 0) throw conflict("همهٔ این دوره‌ها را قبلاً خریده‌ای.");
    const totalToman = items.reduce((sum, i) => sum + i.priceToman, 0);

    // the same basket opened again before expiring returns the open order instead of a duplicate
    const now = new Date();
    const open = await this.prisma.order.findFirst({
      where: { userId, status: "PENDING", expiresAt: { gt: now } },
      orderBy: { createdAt: "desc" },
    });
    // "same basket" = the same set of courses; the open order keeps its frozen prices
    const sameBasket = (o: Order | null): o is Order =>
      !!o &&
      JSON.stringify(
        orderItems(o.items)
          .map((i) => i.courseId)
          .sort(),
      ) === JSON.stringify(items.map((i) => i.courseId).sort());
    if (sameBasket(open)) return { order: toOrderDto(open), reused: true };

    const order = await this.prisma.order.create({
      data: {
        userId,
        totalToman,
        items: JSON.parse(JSON.stringify(items)) as Prisma.InputJsonValue,
        expiresAt: new Date(now.getTime() + ORDER_TTL_MINUTES * 60_000),
      },
    });
    this.audit.log({
      action: AuditAction.ORDER_CREATED,
      actorId: actor.userId,
      actorName: actor.fullName,
      entityType: "order",
      entityId: order.id,
      metadata: { totalToman, courses: items.map((i) => i.courseId) },
      req,
    });
    return { order: toOrderDto(order), reused: false };
  }

  async listMine(
    userId: string,
    page: number,
    pageSize: number,
  ): Promise<{ items: OrderDto[]; meta: ReturnType<typeof pageMeta> }> {
    const where: Prisma.OrderWhereInput = { userId };
    const { skip, take } = skipTake(page, pageSize);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({ where, orderBy: { createdAt: "desc" }, skip, take }),
    ]);
    return { items: rows.map(toOrderDto), meta: pageMeta(total, page, pageSize) };
  }

  async getMine(userId: string, orderId: string): Promise<OrderDto> {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order || order.userId !== userId) throw notFound("سفارش");
    // a paid order whose enrolment is missing (e.g. the process stopped between payment and
    // delivery) is completed the moment its owner looks at it
    if (order.status === "PAID") await this.deliver(order); // only paid orders deliver (deliver checks again)
    return toOrderDto(order);
  }

  /** Owner cancellation of an unpaid order (a payment that is verified later still re-opens it). */
  async cancelMine(
    userId: string,
    orderId: string,
    actor: PrincipalUser,
    req: RequestInfo,
  ): Promise<OrderDto> {
    const current = await this.getMine(userId, orderId);
    if (current.status !== "PENDING") return current;
    const res = await this.prisma.order.updateMany({
      where: { id: orderId, userId, status: "PENDING" },
      data: { status: "CANCELLED" },
    });
    if (res.count) {
      this.audit.log({
        action: AuditAction.ORDER_CANCELLED,
        actorId: actor.userId,
        actorName: actor.fullName,
        entityType: "order",
        entityId: orderId,
        metadata: {},
        req,
      });
    }
    return toOrderDto(await this.prisma.order.findUniqueOrThrow({ where: { id: orderId } }));
  }

  /** Pay the whole order with the wallet balance: one atomic debit + PAID + invoice. */
  async payWithWallet(actor: PrincipalUser, orderId: string, req: RequestInfo): Promise<OrderDto> {
    const existing = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!existing || existing.userId !== actor.userId) throw notFound("سفارش");
    if (existing.status === "PAID") {
      await this.deliver(existing);
      return toOrderDto(existing);
    }
    const buyer = await this.buyer(actor.userId);
    const invoice = await this.prisma.transaction(async (tx) => {
      const locked = (
        await tx.$queryRaw<Order[]>`SELECT * FROM "orders" WHERE "id" = ${orderId} FOR UPDATE`
      )[0]!;
      if (locked.status === "PAID") return null;
      if (locked.status !== "PENDING") throw conflict("این سفارش قابل پرداخت نیست.");
      if (locked.expiresAt < new Date())
        throw new ApiError(ApiErrorCode.GONE, "این سفارش منقضی شده است؛ دوباره سفارش بده.");
      const wallet = await this.wallet.lock(tx, locked.userId);
      await this.wallet.apply(tx, wallet, {
        kind: "PURCHASE",
        amountToman: -locked.totalToman,
        orderId,
        description: `خرید: ${orderItems(locked.items)
          .map((i) => i.title)
          .join("، ")}`,
      });
      const now = new Date();
      await tx.order.update({
        where: { id: orderId },
        data: { status: "PAID", paidWith: "WALLET", paidAt: now },
      });
      return this.invoices.issue(tx, {
        kind: "PURCHASE",
        userId: locked.userId,
        amountToman: locked.totalToman,
        orderId,
        buyerName: buyer.name,
        buyerPhoneEnc: buyer.phoneEnc,
        items: orderItems(locked.items),
      });
    });
    const paid = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    if (invoice) {
      this.audit.log({
        action: AuditAction.ORDER_PAID,
        actorId: actor.userId,
        actorName: actor.fullName,
        entityType: "order",
        entityId: orderId,
        metadata: { method: "WALLET", totalToman: paid.totalToman, invoiceNo: invoice.no },
        req,
      });
    }
    const complete = await this.deliver(paid);
    if (invoice && complete) await this.notifyDelivered(paid, true);
    return toOrderDto(paid);
  }

  /**
   * Marks the order paid inside the gateway settlement transaction. CANCELLED orders are
   * re-opened: the money arrived, so the purchase is honoured.
   */
  async markPaidInTx(
    tx: TransactionClient,
    orderId: string,
    paidWith: string,
    now: Date,
    buyer: { name: string; phoneEnc: string | null },
    paymentId: string,
  ) {
    const locked = (
      await tx.$queryRaw<Order[]>`SELECT * FROM "orders" WHERE "id" = ${orderId} FOR UPDATE`
    )[0];
    if (!locked) return null;
    const buyerInfo = { buyerName: buyer.name, buyerPhoneEnc: buyer.phoneEnc };
    if (locked.status !== "PAID" && locked.status !== "REFUNDED") {
      await tx.order.update({ where: { id: orderId }, data: { status: "PAID", paidWith, paidAt: now } });
      // one invoice per payment (a second payment for the same order gets its own invoice)
      return this.invoices.issue(tx, {
        kind: "PURCHASE",
        userId: locked.userId,
        amountToman: locked.totalToman,
        orderId,
        paymentId,
        ...buyerInfo,
        items: orderItems(locked.items),
      });
    }
    // The order was already paid (or refunded) when the gateway verified this payment: the
    // learner's money must not disappear — it comes back to the wallet with a TOPUP invoice.
    // (locked.totalToman is the order price; the payment amount is what the gateway verified.)
    return { creditToman: true, userId: locked.userId, orderId };
  }

  /**
   * Enrols the learner in every course of a paid order; safe to repeat. True when all are active.
   * Only a PAID order delivers — a refunded or cancelled one never re-opens access, whatever
   * payment row points at it — and an enrolment that staff (or a refund) deliberately cancelled
   * stays cancelled: delivery counts it as not delivered instead of silently re-activating it.
   */
  async deliver(order: Pick<Order, "id" | "userId" | "items" | "status" | "paidAt">): Promise<boolean> {
    if (order.status !== "PAID") return false;
    const items = orderItems(order.items);
    let delivered = 0;
    for (const item of items) {
      try {
        const enrollment = await this.learning.enrollFromOrder(order.userId, item.courseId, SYSTEM_REQ, order.paidAt);
        if (enrollment.status === "ACTIVE" || enrollment.status === "COMPLETED") delivered += 1;
      } catch (e) {
        this.log.warn(
          `order ${order.id}: course ${item.courseId} not delivered yet — ${(e as Error).message}`,
        );
      }
    }
    return delivered > 0 && delivered === items.length;
  }

  /**
   * One "your order is ready" per order: a fresh payment always notifies; the repair path
   * (reconcile re-delivering a paid order) only notifies when none was sent since the payment.
   */
  async notifyDelivered(
    order: Pick<Order, "id" | "userId" | "items" | "paidAt" | "status">,
    fresh = false,
  ): Promise<void> {
    if (order.status !== "PAID") return;
    if (!fresh) {
      const already = await this.prisma.notification.findFirst({
        where: {
          userId: order.userId,
          kind: "ORDER_DELIVERED",
          createdAt: { gte: order.paidAt ?? new Date(0) },
        },
        select: { id: true },
      });
      if (already) return;
    }
    const titles = orderItems(order.items)
      .map((i) => i.title)
      .join("، ");
    await notifyQuietly(this.notifications, this.log, "order delivered", order.userId, {
      kind: "ORDER_DELIVERED",
      title: "سفارش شما آماده است",
      body: `دسترسی به «${titles}» فعال شد. از پیشخوان یا بخش «یادگیری» شروع کن.`,
      link: "/dashboard",
    });
  }

  /** Unpaid orders past their TTL are closed by the reconciliation tick. */
  async expirePending(now = new Date()): Promise<number> {
    const res = await this.prisma.order.updateMany({
      where: { status: "PENDING", expiresAt: { lt: now } },
      data: { status: "CANCELLED" },
    });
    return res.count;
  }

  /** Paid orders of the last week whose courses are not (all) delivered are completed. */
  async deliverPending(): Promise<number> {
    const recent = await this.prisma.order.findMany({
      where: { status: "PAID", paidAt: { gte: new Date(Date.now() - 7 * 86_400_000) } },
      select: { id: true, userId: true, items: true, paidAt: true, status: true },
    });
    let fixed = 0;
    for (const order of recent) {
      const items = orderItems(order.items);
      const rows = await this.prisma.enrollment.findMany({
        where: { userId: order.userId, courseId: { in: items.map((i) => i.courseId) } },
        select: { status: true, cancelledBy: true },
      });
      // every item has its enrolment and at least one was cancelled deliberately (staff/refund):
      // that is a decision to keep, not a delivery gap to repair every minute
      const deliberatelyCancelled = rows.some((r) => r.status === "CANCELLED" && r.cancelledBy);
      if (rows.length >= items.length && deliberatelyCancelled) continue;
      const active = rows.filter((r) => r.status === "ACTIVE" || r.status === "COMPLETED").length;
      if (active < items.length) {
        fixed += 1;
        if (await this.deliver(order)) await this.notifyDelivered(order);
      }
    }
    return fixed;
  }

  // ---------- administration ----------

  /** display names for a set of user ids (one query) */
  async userNames(ids: string[]): Promise<Map<string, string>> {
    const rows = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, fullName: true },
    });
    return new Map(rows.map((u) => [u.id, u.fullName]));
  }

  async list(query: OrderQuery): Promise<{
    items: Array<OrderDto & { userId: string; userName: string }>;
    meta: ReturnType<typeof pageMeta>;
  }> {
    const where: Prisma.OrderWhereInput = {};
    if (query.status) where.status = query.status;
    const { skip, take } = skipTake(query.page, query.pageSize);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({ where, orderBy: { createdAt: "desc" }, skip, take }),
    ]);
    const names = await this.userNames(rows.map((o) => o.userId));
    return {
      items: rows.map((o) => ({ ...toOrderDto(o), userId: o.userId, userName: names.get(o.userId) ?? "—" })),
      meta: pageMeta(total, query.page, query.pageSize),
    };
  }

  /**
   * Staff refund. WALLET: the total returns to the learner's wallet (one REFUND ledger row).
   * MANUAL: refunded outside the system (bank transfer, gateway panel) — recorded only, so the
   * money movement is never claimed by us. Enrolments that came from this purchase are cancelled.
   */
  async refund(
    orderId: string,
    input: OrderRefundInput,
    actor: PrincipalUser,
    req: RequestInfo,
  ): Promise<OrderDto> {
    const existing = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    if (existing.status === "REFUNDED") throw conflict("این سفارش قبلاً مسترد شده است.");
    if (existing.status !== "PAID") throw conflict("فقط سفارش پرداخت‌شده قابل استرداد است.");
    await this.prisma.transaction(async (tx) => {
      const locked = (
        await tx.$queryRaw<Order[]>`SELECT * FROM "orders" WHERE "id" = ${orderId} FOR UPDATE`
      )[0]!;
      if (locked.status === "REFUNDED") throw conflict("این سفارش قبلاً مسترد شده است.");
      if (input.method === "WALLET") {
        const wallet = await this.wallet.lock(tx, locked.userId);
        await this.wallet.apply(tx, wallet, {
          kind: "REFUND",
          amountToman: locked.totalToman,
          orderId,
          description: `استرداد سفارش — ${input.note}`,
          createdBy: actor.userId,
        });
      }
      await tx.order.update({ where: { id: orderId }, data: { status: "REFUNDED" } });
    });
    // the access that came from this purchase ends (through the learning service, so a hosted
    // video licence is blocked as well); an enrolment the learner got in another way is kept
    const paid = await this.prisma.enrollment.findMany({
      where: {
        userId: existing.userId,
        courseId: { in: orderItems(existing.items).map((i) => i.courseId) },
        source: "PAYMENT",
        status: "ACTIVE",
      },
      select: { id: true },
    });
    for (const enrollment of paid)
      await this.learning.setEnrollmentStatus(enrollment.id, { status: "CANCELLED" }, actor, req, "REFUND");
    this.audit.log({
      action: AuditAction.ORDER_REFUNDED,
      actorId: actor.userId,
      actorName: actor.fullName,
      entityType: "order",
      entityId: orderId,
      metadata: { method: input.method, totalToman: existing.totalToman, note: input.note },
      req,
    });
    await notifyQuietly(this.notifications, this.log, "refund", existing.userId, {
      kind: "REFUND",
      title: "سفارش شما استرداد شد",
      body:
        input.method === "WALLET"
          ? `${toman(existing.totalToman)} تومان به کیف پول شما برگشت داده شد. دسترسی به دوره‌های این سفارش پایان یافت.`
          : `${toman(existing.totalToman)} تومان این سفارش از طریق بانک به شما برگشت داده شده است. دسترسی به دوره‌های این سفارش پایان یافت.`,
      link: "/me/invoices",
    });
    return toOrderDto(await this.prisma.order.findUniqueOrThrow({ where: { id: orderId } }));
  }
}
