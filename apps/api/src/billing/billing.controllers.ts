import { All, Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Req, Res } from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import {
  orderCreateSchema,
  orderQuerySchema,
  paymentCreateSchema,
  paymentQuerySchema,
  walletAdjustSchema,
  orderRefundSchema,
  searchSchema,
  hasPermission,
  type OrderCreateInput,
  type OrderQuery,
  type OrderRefundInput,
  type PaymentCreateInput,
  type PaymentQuery,
  type WalletAdjustInput,
} from "@raderah/shared";
import {
  AuthRequest,
  CurrentUser,
  Public,
  RequirePermission,
  requestInfo,
  type PrincipalUser,
  type RequestWithAuth,
} from "../auth/principal.js";
import { forbidden, notFound, ok, pageMeta, zodPipe } from "../common/index.js";
import { InvoiceService } from "./invoices.service.js";
import { OrdersService } from "./orders.service.js";
import { PaymentsService } from "./payments.service.js";
import { WalletService } from "./wallet.service.js";

const idParams = z.object({ id: z.string().trim().min(1).max(26) });
const userIdParams = z.object({ userId: z.string().trim().min(1).max(26) });
const callbackParams = z.object({ gateway: z.enum(["zarinpal", "idpay"]) });
const fakeParams = z.object({
  authority: z.string().trim().min(1).max(120),
  outcome: z.enum(["pay", "cancel"]),
});

@Controller("payments")
export class PaymentsController {
  constructor(private readonly paymentsSvc: PaymentsService) {}

  /** public: is online payment available, which gateway, limits (no secrets) */
  @Public()
  @Get("config")
  async config() {
    return ok(await this.paymentsSvc.config());
  }

  @HttpCode(200)
  @Post()
  async initiate(
    @Body(zodPipe(paymentCreateSchema)) body: PaymentCreateInput,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.paymentsSvc.initiate(actor, body, requestInfo(req)));
  }

  @Get()
  async listMine(
    @Query(zodPipe(searchSchema)) query: { page: number; pageSize: number },
    @CurrentUser() actor: PrincipalUser,
  ) {
    const { page, pageSize } = query;
    const { items, meta } = await this.paymentsSvc.listMine(actor.userId, page, pageSize);
    return ok(items, meta);
  }

  /** one payment of the caller (the result page reads this after the redirect) */
  @Get(":id")
  async get(@Param(zodPipe(idParams)) params: { id: string }, @CurrentUser() actor: PrincipalUser) {
    return ok(await this.paymentsSvc.get(actor, params.id));
  }

  /** "بررسی وضعیت": asks the gateway now (rate limited) */
  @HttpCode(200)
  @Post(":id/check")
  async check(
    @Param(zodPipe(idParams)) params: { id: string },
    @Body() _body: unknown,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.paymentsSvc.check(actor, params.id, requestInfo(req)));
  }

  /**
   * Where the gateway sends the learner back to (GET or POST, both supported). It never shows
   * anything itself: it verifies the payment with the gateway and redirects to the SPA's result
   * page, which then reads the server-verified status.
   */
  @Public()
  @All("callback/:gateway")
  async callback(
    @Param(zodPipe(callbackParams)) params: { gateway: "zarinpal" | "idpay" },
    @Query() query: Record<string, string>,
    @Req() req: RequestWithAuth,
    @Res() res: Response,
  ) {
    const source =
      req.method === "GET" ? query : { ...query, ...(req.body as Record<string, string> | undefined) };
    const target = await this.paymentsSvc.handleCallback(params.gateway, source, requestInfo(req));
    return res.redirect(302, target);
  }

  /** Development/tests only: the fake gateway's "bank page" ends here, then the real callback runs. */
  @Public()
  @Get("fake/:authority/:outcome")
  async fakeOutcome(
    @Param(zodPipe(fakeParams)) params: { authority: string; outcome: "pay" | "cancel" },
    @Res() res: Response,
  ) {
    const fake = this.paymentsSvc.fake;
    if (!fake) throw notFound();
    const payment = await this.paymentsSvc.findByAuthority(params.authority);
    if (!payment) throw notFound("پرداخت");
    fake.setOutcome(params.authority, params.outcome === "pay" ? "PAID" : "UNPAID");
    // the bank page "belongs" to the payment's gateway, whatever was initiated since
    fake.name = payment.gateway.toLowerCase() as "zarinpal" | "idpay";
    const paramsQuery = params.outcome === "pay" ? "Status=OK" : "Status=NOK";
    const query =
      fake.name === "zarinpal"
        ? `Authority=${encodeURIComponent(params.authority)}&${paramsQuery}`
        : `id=${encodeURIComponent(params.authority)}&order_id=${encodeURIComponent(payment.gatewayOrderId)}&status=${params.outcome === "pay" ? 100 : 7}&track_id=123456`;
    return res.redirect(302, `/api/v1/payments/callback/${fake.name}?${query}`);
  }
}

/** everything a signed-in student owns: wallet, orders, invoices */
@Controller("me")
export class MeBillingController {
  constructor(
    private readonly walletSvc: WalletService,
    private readonly ordersSvc: OrdersService,
    private readonly invoiceSvc: InvoiceService,
  ) {}

  @Get("wallet")
  async wallet(@CurrentUser() actor: PrincipalUser) {
    if (actor.role !== "STUDENT") throw forbidden("کیف پول فقط برای حساب دانش‌آموزی است.");
    return ok(await this.walletSvc.walletOf(actor.userId));
  }

  @Get("wallet/transactions")
  async transactions(
    @Query(zodPipe(searchSchema)) query: { page: number; pageSize: number },
    @CurrentUser() actor: PrincipalUser,
  ) {
    if (actor.role !== "STUDENT") throw forbidden("کیف پول فقط برای حساب دانش‌آموزی است.");
    const { page, pageSize } = query;
    const { items, total } = await this.walletSvc.history(actor.userId, page, pageSize);
    return ok(items, pageMeta(total, page, pageSize));
  }

  @HttpCode(200)
  @Post("orders")
  async createOrder(
    @Body(zodPipe(orderCreateSchema)) body: OrderCreateInput,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    const { order, reused } = await this.ordersSvc.create(
      actor.userId,
      body.courseIds,
      actor,
      requestInfo(req),
    );
    return ok(order, { reused });
  }

  @Get("orders")
  async listOrders(
    @Query(zodPipe(searchSchema)) query: { page: number; pageSize: number },
    @CurrentUser() actor: PrincipalUser,
  ) {
    const { items, meta } = await this.ordersSvc.listMine(actor.userId, query.page, query.pageSize);
    return ok(items, meta);
  }

  @Get("orders/:id")
  async getOrder(@Param(zodPipe(idParams)) params: { id: string }, @CurrentUser() actor: PrincipalUser) {
    return ok(await this.ordersSvc.getMine(actor.userId, params.id));
  }

  @Delete("orders/:id")
  async cancelOrder(
    @Param(zodPipe(idParams)) params: { id: string },
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.ordersSvc.cancelMine(actor.userId, params.id, actor, requestInfo(req)));
  }

  /** pay the whole order with the wallet balance */
  @HttpCode(200)
  @Post("orders/:id/pay")
  async payWithWallet(
    @Param(zodPipe(idParams)) params: { id: string },
    @Body() _body: unknown,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.ordersSvc.payWithWallet(actor, params.id, requestInfo(req)));
  }

  @Get("invoices")
  async invoices(
    @Query(zodPipe(searchSchema)) query: { page: number; pageSize: number },
    @CurrentUser() actor: PrincipalUser,
  ) {
    const { page, pageSize } = query;
    const { items, total } = await this.invoiceSvc.list(actor.userId, page, pageSize);
    return ok(items, pageMeta(total, page, pageSize));
  }

  @Get("invoices/:id")
  async invoice(@Param(zodPipe(idParams)) params: { id: string }, @CurrentUser() actor: PrincipalUser) {
    const invoice = await this.invoiceSvc.get(params.id);
    // owner, or staff with `finance.read` (an editor gets the same 404 as a stranger)
    if (
      invoice.userId !== actor.userId &&
      !(actor.role !== "STUDENT" && hasPermission(actor.role, "finance.read"))
    )
      throw notFound("صورتحساب");
    return ok(invoice);
  }
}

@Controller("admin")
export class BillingAdminController {
  constructor(
    private readonly paymentsSvc: PaymentsService,
    private readonly ordersSvc: OrdersService,
    private readonly walletSvc: WalletService,
  ) {}

  /** numbers for the admin overview: counts and totals only, never personal data */
  @Get("stats")
  @RequirePermission("users.read")
  async stats() {
    return ok(await this.paymentsSvc.stats());
  }

  @Get("orders")
  @RequirePermission("finance.read")
  async orders(@Query(zodPipe(orderQuerySchema)) query: OrderQuery) {
    const { items, meta } = await this.ordersSvc.list(query);
    return ok(items, meta);
  }

  @HttpCode(200)
  @Post("orders/:id/refund")
  @RequirePermission("finance.manage")
  async refund(
    @Param(zodPipe(idParams)) params: { id: string },
    @Body(zodPipe(orderRefundSchema)) body: OrderRefundInput,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.ordersSvc.refund(params.id, body, actor, requestInfo(req)));
  }

  @Get("payments")
  @RequirePermission("finance.read")
  async payments(@Query(zodPipe(paymentQuerySchema)) query: PaymentQuery) {
    const { items, meta } = await this.paymentsSvc.list(query);
    return ok(items, meta);
  }

  @Post("payments/:id/check")
  @RequirePermission("finance.manage")
  async checkPayment(
    @Param(zodPipe(idParams)) params: { id: string },
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.paymentsSvc.adminCheck(params.id, actor, requestInfo(req)));
  }

  /** manual credit (positive) or debit (negative) of a learner's wallet — always audited */
  @HttpCode(200)
  @Post("users/:userId/wallet/adjust")
  @RequirePermission("finance.manage")
  async adjust(
    @Param(zodPipe(userIdParams)) params: { userId: string },
    @Body(zodPipe(walletAdjustSchema)) body: WalletAdjustInput,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(
      await this.walletSvc.adjust(params.userId, body.deltaToman, body.reason, actor, requestInfo(req)),
    );
  }
}
