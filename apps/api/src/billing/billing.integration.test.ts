/**
 * Phase 5 over the real HTTP pipeline with the fake gateway: everything between "start a payment"
 * and "the learner owns the course" runs for real — callback, gateway verification, settlement,
 * ledger, invoice, delivery — only the gateway itself is scripted.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import request from "supertest";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { ApiErrorCode } from "@raderah/shared";
import { createTestApp, resetDb } from "../../test/app.helper.js";
import {
  cookieHeader,
  createStaff,
  expectStatus,
  signInStudent,
  withSession,
  type Jar,
} from "../../test/http.helpers.js";
import { seedReferenceContent } from "../../prisma/seed/content.js";
import { PrismaService } from "../prisma/index.js";
import { RateLimitService } from "../ratelimit/index.js";
import { SettingsService } from "../settings/index.js";
import { OrdersService, PAYMENT_TTL_MS, PaymentsService, WalletService } from "./index.js";
import type { PrincipalUser } from "../auth/principal.js";

let app: NestExpressApplication;
let api: ReturnType<typeof request>;
let prisma: PrismaService;
let rl: RateLimitService;
let payments: PaymentsService;
let wallet: WalletService;
let settings: SettingsService;
const WEB = () => payments.webUrl;
/** a real staff principal (audit rows reference their actor) */
const staffActor = async (): Promise<PrincipalUser> => {
  const admin = await createStaff(app, api, "finance@example.com", "SUPER_ADMIN");
  const user = (await api.get("/api/v1/auth/me").set("Cookie", cookieHeader(admin))).body.data.user;
  return {
    sessionId: "test",
    userId: user.id,
    kind: "STAFF",
    role: "SUPER_ADMIN",
    status: "ACTIVE",
    fullName: user.fullName,
    mfaEnabled: true,
  };
};

const COURSE = "car-electrical-system"; // published in the reference seed
const PRICE = 150_000;
const BONUS = 50_000;

const me = async (jar: Jar) =>
  (await api.get("/api/v1/auth/me").set("Cookie", cookieHeader(jar))).body.data.user.id as string;
const balanceOf = async (userId: string) =>
  (await prisma.wallet.findUniqueOrThrow({ where: { userId } })).balanceToman;
const ledger = (userId: string) =>
  prisma.walletTransaction.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });

beforeAll(async () => {
  app = await createTestApp();
  prisma = app.get(PrismaService);
  rl = app.get(RateLimitService);
  payments = app.get(PaymentsService);
  wallet = app.get(WalletService);
  settings = app.get(SettingsService);
  api = request(app.getHttpServer());
  expect(payments.fake).not.toBeNull(); // the tests need the fake gateway
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetDb(prisma);
  await rl.clear();
  await seedReferenceContent(prisma);
  settings.invalidateAll();
  payments.fake!.reset();
  await prisma.course.update({ where: { id: COURSE }, data: { price: PRICE } });
});

/** opens a gateway top-up and returns the payment + its authority */
async function topup(jar: Jar, amountToman: number) {
  const res = await withSession(api.post("/api/v1/payments"), jar).send({
    purpose: "WALLET_TOPUP",
    amountToman,
  });
  expectStatus(res, 200);
  expect(res.body.data.payUrl).toMatch(
    new RegExp(`^${WEB().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/#/pay/fake\\?gateway=zarinpal&authority=`),
  );
  const authority = await prisma.payment.findUniqueOrThrow({ where: { id: res.body.data.payment.id } });
  return { payment: res.body.data.payment as { id: string }, authority: authority.authority! };
}

describe("wallet and welcome bonus", () => {
  it("grants the welcome bonus exactly once, on sign-up and on first open, and lists ledger rows", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const id = await me(student);
    // granted eagerly at sign-up
    expect(await balanceOf(id)).toBe(BONUS);
    expect((await ledger(id)).map((t) => t.kind)).toEqual(["WELCOME_BONUS"]);

    const res = await api.get("/api/v1/me/wallet").set("Cookie", cookieHeader(student));
    expectStatus(res, 200);
    expect(res.body.data).toMatchObject({
      balanceToman: BONUS,
      recent: [
        {
          kind: "WELCOME_BONUS",
          amountToman: BONUS,
          balanceAfterToman: BONUS,
          description: "هدیهٔ خوش‌آمدگویی",
        },
      ],
    });
    await wallet.walletOf(id); // opening again never grants again
    await wallet.grantWelcomeBonus(id); // nor does an explicit call
    expect(await balanceOf(id)).toBe(BONUS);
    expect(await prisma.walletTransaction.count({ where: { userId: id, kind: "WELCOME_BONUS" } })).toBe(1);

    // the bonus follows the setting at grant time (nothing is "owed" later)
    await settings.set("WALLET_WELCOME_BONUS_TOMAN", 0);
    const other = await signInStudent(app, api, "09120000002");
    expect(await balanceOf(await me(other))).toBe(0);
    await settings.set("WALLET_WELCOME_BONUS_TOMAN", 20_000);
    await wallet.walletOf(await me(other)); // never granted → granted now with the current value
    await wallet.walletOf(await me(other));
    expect(await balanceOf(await me(other))).toBe(20_000);

    // staff have no wallet
    const admin = await createStaff(app, api, "admin@example.com", "ADMIN");
    expectStatus(await withSession(api.get("/api/v1/me/wallet"), admin), 403);
    expect((await api.get("/api/v1/me/wallet")).status).toBe(401);
  });

  it("staff adjust the balance with a reason; overdrawing is refused; editors cannot", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const id = await me(student);
    const admin = await createStaff(app, api, "admin@example.com", "ADMIN");
    const editor = await createStaff(app, api, "ed@example.com", "EDITOR");

    expectStatus(
      await withSession(api.post(`/api/v1/admin/users/${id}/wallet/adjust`), admin).send({
        deltaToman: 10_000,
        reason: "اصلاح دستی",
      }),
      200,
    );
    expect(await balanceOf(id)).toBe(BONUS + 10_000);
    expect((await ledger(id)).at(-1)).toMatchObject({
      kind: "ADJUSTMENT",
      amountToman: 10_000,
      balanceAfterToman: BONUS + 10_000,
      createdBy: await me(admin),
    });

    expect(
      (await withSession(api.post(`/api/v1/admin/users/${id}/wallet/adjust`), admin).send({ deltaToman: -1 }))
        .status,
    ).toBe(400);
    expect(
      (
        await withSession(api.post(`/api/v1/admin/users/${id}/wallet/adjust`), admin).send({
          deltaToman: -(BONUS + 10_000 + 1),
          reason: "زیاده",
        })
      ).status,
    ).toBe(402);
    expect(await balanceOf(id)).toBe(BONUS + 10_000);
    expect(
      (
        await withSession(api.post(`/api/v1/admin/users/${id}/wallet/adjust`), editor).send({
          deltaToman: 10_000,
          reason: "hello",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await withSession(api.post("/api/v1/admin/users/nope/wallet/adjust"), admin).send({
          deltaToman: 10_000,
          reason: "hello",
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await withSession(api.post(`/api/v1/admin/users/${await me(admin)}/wallet/adjust`), admin).send({
          deltaToman: 10_000,
          reason: "hello",
        })
      ).status,
    ).toBe(404);
  });
});

describe("gateway payments", () => {
  it("public config and a top-up that is only credited after the gateway confirms it — never from callback parameters", async () => {
    const config = await api.get("/api/v1/payments/config");
    expectStatus(config, 200);
    expect(config.body.data).toEqual({
      provider: "zarinpal",
      sandbox: true,
      minTopupToman: 10_000,
      maxTopupToman: 50_000_000,
      welcomeBonusToman: BONUS,
    });

    const student = await signInStudent(app, api, "09120000001");
    const id = await me(student);
    // amount rules come from settings
    expect(
      (
        await withSession(api.post("/api/v1/payments"), student).send({
          purpose: "WALLET_TOPUP",
          amountToman: 9_999,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await withSession(api.post("/api/v1/payments"), student).send({
          purpose: "WALLET_TOPUP",
          amountToman: 50_000_001,
        })
      ).status,
    ).toBe(400);
    // only the configured gateway may be chosen
    expect(
      (
        await withSession(api.post("/api/v1/payments"), student).send({
          purpose: "WALLET_TOPUP",
          amountToman: 20_000,
          gateway: "idpay-other-site",
        })
      ).status,
    ).toBe(400);

    const { payment, authority } = await topup(student, 20_000);
    expect(await balanceOf(id)).toBe(BONUS); // nothing yet

    // a callback that merely *says* OK proves nothing: the gateway (fake) has no "paid" outcome
    const lied = await api
      .get(`/api/v1/payments/callback/zarinpal?Authority=${authority}&Status=OK`)
      .redirects(0);
    expect(lied.status).toBe(302);
    expect(lied.headers.location).toBe(`${WEB()}/#/pay/result?p=${payment.id}`);
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe("FAILED");
    expect(await balanceOf(id)).toBe(BONUS);

    // the learner's own status check never invents a payment either
    const mine = await withSession(api.get("/api/v1/payments"), student);
    expect(mine.body.data.map((p: { id: string; status: string }) => [p.id, p.status])).toContainEqual([
      payment.id,
      "FAILED",
    ]);
    expect(JSON.stringify(mine.body)).not.toMatch(/authority|gatewayOrderId/);

    // a real (fake-gateway) payment: bank page → outcome → callback → verify → settle
    const second = await topup(student, 20_000);
    const paid = await api.get(`/api/v1/payments/fake/${second.authority}/pay`).redirects(0);
    expect(paid.headers.location).toMatch(
      new RegExp(`^/api/v1/payments/callback/zarinpal\\?Authority=${second.authority}&Status=OK$`),
    );
    const chain = await api.get(`/api/v1/payments/fake/${second.authority}/pay`).redirects(1); // follows one hop to our callback
    expect(chain.headers.location).toBe(`${WEB()}/#/pay/result?p=${second.payment.id}`);
    expect(await balanceOf(id)).toBe(BONUS + 20_000);
    const settled = await prisma.payment.findUniqueOrThrow({ where: { id: second.payment.id } });
    expect(settled).toMatchObject({
      status: "PAID",
      reference: expect.stringMatching(/^fake-ref-/),
      paidAt: expect.any(Date),
      verifiedAt: settled.paidAt,
    });
    expect((await ledger(id)).map((t) => [t.kind, t.amountToman])).toEqual([
      ["WELCOME_BONUS", BONUS],
      ["TOPUP", 20_000],
    ]);
    const invoice = await prisma.invoice.findFirstOrThrow({ where: { paymentId: second.payment.id } });
    expect(invoice).toMatchObject({
      kind: "TOPUP",
      amountToman: 20_000,
      userId: id,
      buyerName: expect.any(String),
    });
    const shown = await withSession(api.get(`/api/v1/me/invoices/${invoice.id}`), student);
    expect(shown.body.data).toMatchObject({
      id: invoice.id,
      no: invoice.no,
      kind: "TOPUP",
      amountToman: 20_000,
      buyerPhone: "+989120000001",
    });

    // the same callback again (refresh, gateway retry): nothing changes
    await api.get(`/api/v1/payments/callback/zarinpal?Authority=${second.authority}&Status=OK`).redirects(0);
    expect(await balanceOf(id)).toBe(BONUS + 20_000);
    expect(await prisma.walletTransaction.count({ where: { userId: id, kind: "TOPUP" } })).toBe(1);
    expect(await prisma.invoice.count({ where: { paymentId: second.payment.id } })).toBe(1);

    // unknown / foreign callbacks land on the error page and touch nothing
    for (const url of [
      "/api/v1/payments/callback/zarinpal?Authority=unknown&Status=OK",
      `/api/v1/payments/callback/zarinpal?Authority=${second.authority}&Status=OK&amount=1&paid=1`, // already settled → fine, same page
      `/api/v1/payments/callback/idpay?id=${second.authority}&order_id=WRONG&status=100`,
      "/api/v1/payments/callback/idpay?id=&status=100",
    ]) {
      const res = await api.get(url).redirects(0);
      expect(res.status).toBe(302);
    }
    expect(await balanceOf(id)).toBe(BONUS + 20_000);
    expect(
      (
        await api
          .get(`/api/v1/payments/callback/idpay?id=${second.authority}&order_id=WRONG&status=100`)
          .redirects(0)
      ).headers.location,
    ).toBe(`${WEB()}/#/pay/result?error=notfound`);
  });

  it("walks the IDPay callback shape through the same pipeline (rial conversion happens in the adapter)", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const id = await me(student);
    const res = await withSession(api.post("/api/v1/payments"), student).send({
      purpose: "WALLET_TOPUP",
      amountToman: 30_000,
      gateway: "idpay",
    });
    expectStatus(res, 200);
    const row = await prisma.payment.findUniqueOrThrow({ where: { id: res.body.data.payment.id } });
    expect(row.gateway).toBe("IDPAY");
    expect(payments.fake!.requests.at(-1)).toMatchObject({
      amountToman: 30_000,
      gatewayOrderId: row.gatewayOrderId,
    });
    // the gateway's GET callback only names the payment: id + our order id
    payments.fake!.setOutcome(row.authority!, "PAID");
    const back = await api
      .get(
        `/api/v1/payments/callback/idpay?id=${row.authority}&order_id=${row.gatewayOrderId}&status=7&track_id=9`,
      )
      .redirects(0);
    expect(back.headers.location).toBe(`${WEB()}/#/pay/result?p=${row.id}`); // status=7 in the URL is ignored
    expect(await balanceOf(id)).toBe(BONUS + 30_000);
    // a POST callback is accepted too
    const again = await api
      .post(`/api/v1/payments/callback/idpay?id=${row.authority}&order_id=${row.gatewayOrderId}`)
      .send({ status: "100" });
    expectStatus(again, 302);
    expect(await balanceOf(id)).toBe(BONUS + 30_000);
  });

  it("a gateway that refuses the request or cannot verify leaves nothing to charge", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const id = await me(student);
    payments.fake!.failNextRequest = true;
    const refused = await withSession(api.post("/api/v1/payments"), student).send({
      purpose: "WALLET_TOPUP",
      amountToman: 20_000,
    });
    expect(refused.status).toBe(503);
    expect(refused.body.error.code).toBe(ApiErrorCode.SERVICE_UNAVAILABLE);
    const [row] = await prisma.payment.findMany();
    expect(row).toMatchObject({
      status: "FAILED",
      authority: null,
      failureReason: "fake gateway unavailable",
    });

    const { payment, authority } = await topup(student, 20_000);
    payments.fake!.setOutcome(authority, "PAID");
    payments.fake!.failNextVerify = true;
    expectStatus(await withSession(api.post(`/api/v1/payments/${payment.id}/check`), student).send({}), 200); // not conclusive → still open
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe("PENDING");
    expect(await balanceOf(id)).toBe(BONUS);
    const later = await withSession(api.post(`/api/v1/payments/${payment.id}/check`), student).send({});
    expect(later.body.data.status).toBe("PAID");
    expect(await balanceOf(id)).toBe(BONUS + 20_000);
  });

  it("reconciles open payments and expired orders; a payment verified twice is credited once", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const id = await me(student);
    const { authority } = await topup(student, 20_000);
    payments.fake!.setOutcome(authority, "PAID");
    // too fresh for the reconciler
    expect(await payments.reconcile()).toEqual({ checked: 0 });
    await prisma.payment.update({
      where: { authority },
      data: { initiatedAt: new Date(Date.now() - 120_000) },
    });
    expect(await payments.reconcile()).toEqual({ checked: 1 });
    expect(await balanceOf(id)).toBe(BONUS + 20_000);
    await payments.reconcile(); // the payment is closed now
    expect(await balanceOf(id)).toBe(BONUS + 20_000);
    expect(await prisma.walletTransaction.count({ where: { userId: id, kind: "TOPUP" } })).toBe(1);

    // the settlement itself is idempotent under a duplicate verdict
    const before = await prisma.payment.findUniqueOrThrow({ where: { authority } });
    expect(
      await payments.settle(before.id, { outcome: "PAID", reference: "dup" }, "reconcile", {
        userAgent: "test",
      }),
    ).toBe("PAID");
    expect(await balanceOf(id)).toBe(BONUS + 20_000);

    // orders past their TTL are closed by the same tick
    const order = await withSession(api.post("/api/v1/me/orders"), student).send({ courseIds: [COURSE] });
    await prisma.order.update({
      where: { id: order.body.data.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await payments.reconcile();
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.body.data.id } })).status).toBe(
      "CANCELLED",
    );
  });
});

describe("administration", () => {
  it("lists carry the learner's name, the overview counts real rows, and editors see none of it", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const id = await me(student);
    await wallet.adjust(id, PRICE, "اعتبار آزمایشی", await staffActor(), {});
    const order = (await withSession(api.post("/api/v1/me/orders"), student).send({ courseIds: [COURSE] }))
      .body.data as { id: string };
    await withSession(api.post(`/api/v1/me/orders/${order.id}/pay`), student).send({});
    const { payment, authority } = await topup(student, 20_000);
    payments.fake!.setOutcome(authority, "PAID");
    await api.get(`/api/v1/payments/fake/${authority}/pay`).redirects(1);

    const admin = await createStaff(app, api, "admin@example.com", "ADMIN");
    const editor = await createStaff(app, api, "ed@example.com", "EDITOR");
    const orders = await withSession(api.get("/api/v1/admin/orders"), admin);
    expectStatus(orders, 200);
    expect(orders.body.data).toHaveLength(1);
    expect(orders.body.data[0]).toMatchObject({
      id: order.id,
      userId: id,
      userName: await prisma.user.findUniqueOrThrow({ where: { id } }).then((u) => u.fullName),
      paidWith: "WALLET",
    });
    expect(JSON.stringify(orders.body)).not.toMatch(/authority|gatewayOrderId/);
    const pays = await withSession(api.get("/api/v1/admin/payments?status=PAID"), admin);
    expect(
      pays.body.data.map((p: { id: string; userName: string; amountToman: number }) => [
        p.id,
        p.userName,
        p.amountToman,
      ]),
    ).toEqual([[payment.id, expect.any(String), 20_000]]);
    expect((await withSession(api.get("/api/v1/admin/payments"), editor)).status).toBe(403);
    expect((await withSession(api.get("/api/v1/admin/stats"), editor)).status).toBe(403);

    const stats = await withSession(api.get("/api/v1/admin/stats"), admin);
    expectStatus(stats, 200);
    expect(stats.body.data).toMatchObject({
      users: { total: 4, suspended: 0, staff: 3 }, // the student, the ADMIN and EDITOR, plus the SUPER_ADMIN created by staffActor() // one student + two staff
      courses: { published: expect.any(Number) },
      enrolments: { active: 1, completed: 0, cancelled: 0 },
      finance: { paidOrders: 1, revenueToman: PRICE, pendingPayments: 0, invoices: 2 },
      reviews: { pending: 0 },
    });
    expect(stats.body.data.finance.walletBalancesToman).toBe(BONUS + 20_000);
    expect(JSON.stringify(stats.body)).not.toMatch(new RegExp(id)); // counts only — no personal data
  });
});

describe("orders and checkout", () => {
  it("creates a basket with frozen prices, pays it with the wallet and delivers the course exactly once", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const id = await me(student);
    // a priced course cannot be enrolled in directly
    const direct = await withSession(api.post(`/api/v1/courses/${COURSE}/enroll`), student).send({});
    expectStatus(direct, 402);
    expect(direct.body.error.details).toEqual({ courseId: COURSE, price: PRICE });

    const first = await withSession(api.post("/api/v1/me/orders"), student).send({ courseIds: [COURSE] });
    expectStatus(first, 200);
    expect(first.body.data).toMatchObject({
      status: "PENDING",
      totalToman: PRICE,
      items: [{ courseId: COURSE, priceToman: PRICE }],
      paidWith: null,
    });
    expect(first.body.meta).toEqual({ reused: false });
    await prisma.course.update({ where: { id: COURSE }, data: { price: 999_999 } }); // price changes later do not touch open orders
    const again = await withSession(api.post("/api/v1/me/orders"), student).send({ courseIds: [COURSE] });
    expect(again.body).toMatchObject({
      data: { id: first.body.data.id, totalToman: PRICE },
      meta: { reused: true },
    });

    // not enough money yet: the API says so with the figures
    const short = await withSession(api.post(`/api/v1/me/orders/${first.body.data.id}/pay`), student).send(
      {},
    );
    expectStatus(short, 402);
    expect(short.body.error.details).toEqual({ balanceToman: BONUS, shortfallToman: PRICE - BONUS });

    const other = await signInStudent(app, api, "09120000002");
    expect((await withSession(api.get(`/api/v1/me/orders/${first.body.data.id}`), other)).status).toBe(404);
    expect(
      (await withSession(api.post(`/api/v1/me/orders/${first.body.data.id}/pay`), other).send({})).status,
    ).toBe(404);
    expect(
      (await withSession(api.post("/api/v1/me/orders"), other).send({ courseIds: ["missing-course"] }))
        .status,
    ).toBe(404);

    // (the idpay row from an earlier test is absent here: resetDb runs before each test)
    await wallet.adjust(id, PRICE - BONUS, "افزایش آزمایشی", await staffActor(), {});
    const paid = await withSession(api.post(`/api/v1/me/orders/${first.body.data.id}/pay`), student).send({});
    expectStatus(paid, 200);
    expect(paid.body.data).toMatchObject({ status: "PAID", paidWith: "WALLET", totalToman: PRICE });
    const enrollment = await prisma.enrollment.findUniqueOrThrow({
      where: { userId_courseId: { userId: id, courseId: COURSE } },
    });
    expect(enrollment).toMatchObject({ status: "ACTIVE", source: "PAYMENT" });
    expect(await balanceOf(id)).toBe(0);
    expect((await ledger(id)).map((t) => [t.kind, t.amountToman])).toEqual([
      ["WELCOME_BONUS", BONUS],
      ["ADJUSTMENT", PRICE - BONUS],
      ["PURCHASE", -PRICE],
    ]);
    const invoice = await prisma.invoice.findFirstOrThrow({ where: { orderId: first.body.data.id } });
    expect(invoice).toMatchObject({
      kind: "PURCHASE",
      amountToman: PRICE,
      items: [{ courseId: COURSE, title: expect.any(String), priceToman: PRICE }],
    });
    // paying again debits nothing and issues no second invoice
    await withSession(api.post(`/api/v1/me/orders/${first.body.data.id}/pay`), student).send({});
    expect(await balanceOf(id)).toBe(0);
    expect(await prisma.invoice.count({ where: { orderId: first.body.data.id } })).toBe(1);
    // the purchased enrolment is not self-cancellable
    expect((await withSession(api.delete(`/api/v1/me/enrollments/${COURSE}`), student).send()).status).toBe(
      409,
    );

    // the list shows it; a free course never enters a basket
    expect(
      (await withSession(api.get("/api/v1/me/orders"), student)).body.data.map((o: { id: string }) => o.id),
    ).toContain(first.body.data.id);
    await prisma.course.update({ where: { id: COURSE }, data: { price: 0 } });
    expect(
      (await withSession(api.post("/api/v1/me/orders"), other).send({ courseIds: [COURSE] })).status,
    ).toBe(400);
  });

  it("pays an order through the gateway: the amount is the server's, a late payment re-opens a cancelled order", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const id = await me(student);
    const order = await withSession(api.post("/api/v1/me/orders"), student).send({ courseIds: [COURSE] });
    const orderId = order.body.data.id;
    // an amount sent by the client is ignored: the server always charges the order total
    const ignored = await withSession(api.post("/api/v1/payments"), student).send({
      purpose: "ORDER",
      orderId,
      amountToman: 1,
    });
    expectStatus(ignored, 200);
    expect(ignored.body.data.payment.amountToman).toBe(PRICE);
    await prisma.payment.update({
      where: { id: ignored.body.data.payment.id },
      data: { status: "FAILED", finishedAt: new Date() },
    });
    const started = await withSession(api.post("/api/v1/payments"), student).send({
      purpose: "ORDER",
      orderId,
    });
    expectStatus(started, 200);
    expect(started.body.data.payment).toMatchObject({ purpose: "ORDER", orderId, amountToman: PRICE });
    const row = await prisma.payment.findUniqueOrThrow({ where: { id: started.body.data.payment.id } });
    expect(payments.fake!.requests.at(-1)).toMatchObject({
      amountToman: PRICE,
      callbackUrl: expect.stringMatching(/\/api\/v1\/payments\/callback\/zarinpal$/),
    });

    // the learner cancels the order, then "pays anyway": the money is honoured
    expectStatus(await withSession(api.delete(`/api/v1/me/orders/${orderId}`), student).send(), 200);
    payments.fake!.setOutcome(row.authority!, "PAID");
    const back = await api.get(`/api/v1/payments/fake/${row.authority}/pay`).redirects(1); // bank page → our callback → result page
    expect(back.headers.location).toBe(`${WEB()}/#/pay/result?p=${row.id}`);
    expect(await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).toMatchObject({
      status: "PAID",
      paidWith: "ZARINPAL",
    });
    expect(
      (
        await prisma.enrollment.findUniqueOrThrow({
          where: { userId_courseId: { userId: id, courseId: COURSE } },
        })
      ).status,
    ).toBe("ACTIVE");
    expect(await balanceOf(id)).toBe(BONUS); // a gateway payment never touches the wallet
    expect(await prisma.invoice.count({ where: { orderId } })).toBe(1);
    const shown = await withSession(api.get(`/api/v1/payments/${row.id}`), student);
    expect(shown.body.data).toMatchObject({ status: "PAID", reference: expect.stringMatching(/^fake-ref-/) });

    // an expired or paid order cannot start a new payment
    expect(
      (await withSession(api.post("/api/v1/payments"), student).send({ purpose: "ORDER", orderId })).status,
    ).toBe(409);
  });

  it("staff refund to the wallet restores the money and ends the purchase's access; a manual refund is recorded only", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const id = await me(student);
    const admin = await createStaff(app, api, "admin@example.com", "ADMIN");
    const editor = await createStaff(app, api, "ed@example.com", "EDITOR");
    await wallet.adjust(id, PRICE, "اعتبار آزمایشی", await staffActor(), {});
    const order = (await withSession(api.post("/api/v1/me/orders"), student).send({ courseIds: [COURSE] }))
      .body.data as { id: string };
    await withSession(api.post(`/api/v1/me/orders/${order.id}/pay`), student).send({});
    expect(await prisma.enrollment.count({ where: { userId: id, courseId: COURSE, status: "ACTIVE" } })).toBe(
      1,
    );

    expect((await withSession(api.get("/api/v1/admin/orders?status=PAID"), editor)).status).toBe(403);
    const listed = await withSession(api.get("/api/v1/admin/orders?status=PAID"), admin);
    expect(listed.body.data.map((o: { id: string }) => o.id)).toContain(order.id);
    expect(
      (
        await withSession(api.post(`/api/v1/admin/orders/${order.id}/refund`), editor).send({
          method: "WALLET",
          note: "x",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await withSession(api.post(`/api/v1/admin/orders/${order.id}/refund`), admin).send({
          method: "WALLET",
          note: "ok",
        })
      ).status,
    ).toBe(400); // note too short

    const refunded = await withSession(api.post(`/api/v1/admin/orders/${order.id}/refund`), admin).send({
      method: "WALLET",
      note: "درخواست دانش‌آموز",
    });
    expectStatus(refunded, 200);
    expect(refunded.body.data.status).toBe("REFUNDED");
    expect(await balanceOf(id)).toBe(BONUS + PRICE);
    expect((await ledger(id)).at(-1)).toMatchObject({
      kind: "REFUND",
      amountToman: PRICE,
      orderId: order.id,
    });
    expect(
      (
        await prisma.enrollment.findUniqueOrThrow({
          where: { userId_courseId: { userId: id, courseId: COURSE } },
        })
      ).status,
    ).toBe("CANCELLED");
    expect(
      (
        await withSession(api.post(`/api/v1/admin/orders/${order.id}/refund`), admin).send({
          method: "MANUAL",
          note: "دوباره",
        })
      ).status,
    ).toBe(409);

    // manual: no wallet movement, just the record + revoked access
    const second = (await withSession(api.post("/api/v1/me/orders"), student).send({ courseIds: [COURSE] }))
      .body.data as { id: string };
    await withSession(api.post(`/api/v1/me/orders/${second.id}/pay`), student).send({});
    expect(
      (
        await prisma.enrollment.findUniqueOrThrow({
          where: { userId_courseId: { userId: id, courseId: COURSE } },
        })
      ).status,
    ).toBe("ACTIVE");
    const manual = await withSession(api.post(`/api/v1/admin/orders/${second.id}/refund`), admin).send({
      method: "MANUAL",
      note: "بازگشت از پنل درگاه",
    });
    expectStatus(manual, 200);
    expect(await balanceOf(id)).toBe(BONUS + PRICE - PRICE); // the second purchase debited, the manual refund added nothing
    expect(
      (
        await prisma.enrollment.findUniqueOrThrow({
          where: { userId_courseId: { userId: id, courseId: COURSE } },
        })
      ).status,
    ).toBe("CANCELLED");
    const paymentsList = await withSession(api.get("/api/v1/admin/payments"), admin);
    expect(paymentsList.body.meta.total).toBe(0); // both purchases went through the wallet
  });
});

describe("security review (phase 8): refunds, payment windows, overpayments, RBAC", () => {
  const enrollmentStatus = async (userId: string) =>
    (await prisma.enrollment.findUniqueOrThrow({ where: { userId_courseId: { userId, courseId: COURSE } } }))
      .status;
  const paymentOf = async (id: string) => prisma.payment.findUniqueOrThrow({ where: { id } });

  it("a refunded gateway-paid order is not re-opened by a payment status read, a re-check or the repair job", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const id = await me(student);
    const admin = await createStaff(app, api, "admin@example.com", "ADMIN");
    const order = await withSession(api.post("/api/v1/me/orders"), student).send({ courseIds: [COURSE] });
    const orderId = order.body.data.id;
    const started = await withSession(api.post("/api/v1/payments"), student).send({ purpose: "ORDER", orderId });
    const row = await paymentOf(started.body.data.payment.id);
    payments.fake!.setOutcome(row.authority!, "PAID");
    await api.get(`/api/v1/payments/fake/${row.authority}/pay`).redirects(1);
    expect(await enrollmentStatus(id)).toBe("ACTIVE");

    // staff refund: the money returns and the access ends
    const refunded = await withSession(api.post(`/api/v1/admin/orders/${orderId}/refund`), admin).send({
      method: "WALLET",
      note: "درخواست دانش‌آموز",
    });
    expectStatus(refunded, 200);
    expect(await enrollmentStatus(id)).toBe("CANCELLED");

    // the payment row is still PAID: nothing that looks at it may deliver the refunded order
    expectStatus(await withSession(api.get(`/api/v1/payments/${row.id}`), student), 200);
    expectStatus(await withSession(api.post(`/api/v1/payments/${row.id}/check`), student).send({}), 200);
    expectStatus(await withSession(api.post(`/api/v1/payments/${row.id}/check`), admin).send({}), 200);
    expect(await app.get(OrdersService).deliver(await prisma.order.findUniqueOrThrow({ where: { id: orderId } }))).toBe(false);
    expect(await app.get(OrdersService).deliverPending()).toBe(0);
    await payments.reconcile();
    expect(await enrollmentStatus(id)).toBe("CANCELLED");
    expect((await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe("REFUNDED");
    expect(await balanceOf(id)).toBe(BONUS + PRICE);
  });

  it("an unpaid payment stays open until its window closes; a late or post-cancel payment still settles; stale ones are closed", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const id = await me(student);

    // two minutes on the gateway page, not paid yet: "unpaid" from the reconciler is not final
    const { payment, authority } = await topup(student, 20_000);
    await prisma.payment.update({ where: { id: payment.id }, data: { initiatedAt: new Date(Date.now() - 120_000) } });
    expect(await payments.reconcile()).toEqual({ checked: 1 });
    expect((await paymentOf(payment.id)).status).toBe("PENDING");
    expect(await balanceOf(id)).toBe(BONUS);
    // … and the learner paying afterwards is settled normally
    payments.fake!.setOutcome(authority, "PAID");
    await api.get(`/api/v1/payments/fake/${authority}/pay`).redirects(1);
    expect((await paymentOf(payment.id)).status).toBe("PAID");
    expect(await balanceOf(id)).toBe(BONUS + 20_000);

    // cancelled on the bank page (final from the callback), then paid anyway: reopened by a verified payment
    const second = await topup(student, 30_000);
    await api.get(`/api/v1/payments/fake/${second.authority}/cancel`).redirects(1);
    expect((await paymentOf(second.payment.id))).toMatchObject({ status: "FAILED" });
    payments.fake!.setOutcome(second.authority, "PAID");
    await api.get(`/api/v1/payments/fake/${second.authority}/pay`).redirects(1);
    expect((await paymentOf(second.payment.id))).toMatchObject({ status: "PAID", failureReason: null });
    expect(await balanceOf(id)).toBe(BONUS + 50_000);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: second.payment.id, action: "billing.payment_paid" },
      orderBy: { createdAt: "desc" },
    });
    expect(audit.metadata).toMatchObject({ reopened: true });
    expect(await prisma.walletTransaction.count({ where: { userId: id, kind: "TOPUP" } })).toBe(2);

    // the reconciler alone never reopens a closed payment
    const third = await topup(student, 40_000);
    await api.get(`/api/v1/payments/fake/${third.authority}/cancel`).redirects(1);
    payments.fake!.setOutcome(third.authority, "PAID");
    await prisma.payment.update({ where: { id: third.payment.id }, data: { initiatedAt: new Date(Date.now() - 120_000) } });
    await payments.reconcile();
    expect((await paymentOf(third.payment.id)).status).toBe("FAILED");
    expect(await balanceOf(id)).toBe(BONUS + 50_000);

    // nobody paid within the window: the last check closes it for good
    const stale = await topup(student, 50_000);
    await prisma.payment.update({
      where: { id: stale.payment.id },
      data: { initiatedAt: new Date(Date.now() - PAYMENT_TTL_MS - 60_000) },
    });
    await payments.reconcile();
    expect((await paymentOf(stale.payment.id)).status).toBe("FAILED");
    expect(await balanceOf(id)).toBe(BONUS + 50_000);
    expect(await prisma.payment.count({ where: { userId: id, status: "PENDING" } })).toBe(0);
  });

  it("a second verified payment for an already-paid order returns the money to the wallet, with an invoice and a notice", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const id = await me(student);
    const order = await withSession(api.post("/api/v1/me/orders"), student).send({ courseIds: [COURSE] });
    const orderId = order.body.data.id;
    const first = await withSession(api.post("/api/v1/payments"), student).send({ purpose: "ORDER", orderId });
    expectStatus(first, 200);
    // asking again for the same gateway re-opens the same payment instead of piling up payable pages
    const again = await withSession(api.post("/api/v1/payments"), student).send({ purpose: "ORDER", orderId });
    expectStatus(again, 200);
    expect(again.body.data.payment.id).toBe(first.body.data.payment.id);
    expect(await prisma.payment.count({ where: { orderId } })).toBe(1);
    // a different gateway is a second, independent payment
    const other = await withSession(api.post("/api/v1/payments"), student).send({
      purpose: "ORDER",
      orderId,
      gateway: "idpay",
    });
    expectStatus(other, 200);
    const p1 = await paymentOf(first.body.data.payment.id);
    const p2 = await paymentOf(other.body.data.payment.id);
    expect(p2.gateway).toBe("IDPAY");

    // both get verified (a stale tab, a slow bank page …)
    payments.fake!.setOutcome(p1.authority!, "PAID");
    await api.get(`/api/v1/payments/fake/${p1.authority}/pay`).redirects(1);
    expect(await enrollmentStatus(id)).toBe("ACTIVE");
    expect(await balanceOf(id)).toBe(BONUS); // a gateway purchase never touches the wallet
    payments.fake!.setOutcome(p2.authority!, "PAID");
    const cb2 = await api
      .get(`/api/v1/payments/callback/idpay?id=${p2.authority}&order_id=${p2.gatewayOrderId}&status=100`)
      .redirects(0);
    expect(cb2.status).toBe(302);
    expect(cb2.headers.location).toBe(`${WEB()}/#/pay/result?p=${p2.id}`);

    // the second payment: order untouched, money back on the wallet, its own TOPUP invoice
    expect((await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe("PAID");
    expect(await balanceOf(id)).toBe(BONUS + PRICE);
    expect((await ledger(id)).at(-1)).toMatchObject({ kind: "TOPUP", amountToman: PRICE, paymentId: p2.id });
    const invoices = await prisma.invoice.findMany({ where: { userId: id }, orderBy: { no: "asc" } });
    expect(invoices.map((i) => [i.kind, i.orderId === orderId, i.paymentId === p2.id])).toEqual([
      ["PURCHASE", true, false],
      ["TOPUP", false, true],
    ]);
    const note = await prisma.notification.findFirst({ where: { userId: id, kind: "REFUND" } });
    expect(note?.title).toBe("پرداخت اضافی شما به کیف پول برگشت داده شد");
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: p2.id, action: "billing.payment_paid" },
    });
    expect(audit.metadata).toMatchObject({ creditedToWallet: true });
  });

  it("the wallet refuses balances that could not be stored, before any money moves", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const id = await me(student);
    const admin = await createStaff(app, api, "root@example.com", "SUPER_ADMIN");
    const root = (await api.get("/api/v1/auth/me").set("Cookie", cookieHeader(admin))).body.data.user;
    const actor: PrincipalUser = { sessionId: "t", userId: root.id, kind: "STAFF", role: "SUPER_ADMIN", status: "ACTIVE", fullName: root.fullName, mfaEnabled: true };
    await wallet.adjust(id, 1_000_000_000, "اعتبار آزمایشی", actor, {});
    await wallet.adjust(id, 900_000_000, "اعتبار آزمایشی", actor, {});
    expect(await balanceOf(id)).toBe(BONUS + 1_900_000_000);
    // a top-up that would not fit the 32-bit column is refused at initiation …
    const res = await withSession(api.post("/api/v1/payments"), student).send({ purpose: "WALLET_TOPUP", amountToman: 150_000_000 });
    expectStatus(res, 400);
    expect(res.body.error.code).toBe(ApiErrorCode.VALIDATION_FAILED);
    expect(await prisma.payment.count({ where: { userId: id } })).toBe(0);
    // … and the ledger itself is the last line of defence for any other path
    await expect(wallet.adjust(id, 200_000_000, "اعتبار آزمایشی", actor, {})).rejects.toMatchObject({
      code: ApiErrorCode.VALIDATION_FAILED,
    });
    expect(await balanceOf(id)).toBe(BONUS + 1_900_000_000);
  });

  it("editors cannot read, check or re-verify other users' payments and invoices; finance roles can", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const { payment, authority } = await topup(student, 20_000);
    payments.fake!.setOutcome(authority, "PAID");
    await api.get(`/api/v1/payments/fake/${authority}/pay`).redirects(1);
    const invoice = await prisma.invoice.findFirstOrThrow({ where: { paymentId: payment.id } });
    const editor = await createStaff(app, api, "ed@example.com", "EDITOR");
    const admin = await createStaff(app, api, "admin@example.com", "ADMIN");
    // the payment status read and the re-check
    expectStatus(await withSession(api.get(`/api/v1/payments/${payment.id}`), editor), 404);
    expectStatus(await withSession(api.post(`/api/v1/payments/${payment.id}/check`), editor).send({}), 404);
    expectStatus(await withSession(api.get(`/api/v1/me/invoices/${invoice.id}`), editor), 404);
    expectStatus(await withSession(api.get(`/api/v1/payments/${payment.id}`), admin), 200);
    expectStatus(await withSession(api.post(`/api/v1/payments/${payment.id}/check`), admin).send({}), 200);
    expectStatus(await withSession(api.get(`/api/v1/me/invoices/${invoice.id}`), admin), 200);
    expectStatus(await withSession(api.get(`/api/v1/payments/${payment.id}`), student), 200);
  });

  it("the ledger is append-only at the database level", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const id = await me(student);
    const row = await prisma.walletTransaction.findFirstOrThrow({ where: { userId: id } });
    await expect(prisma.$executeRawUnsafe(`UPDATE "wallet_transactions" SET "amountToman" = 1 WHERE "id" = '${row.id}'`)).rejects.toThrow(
      /append-only/,
    );
    await expect(prisma.$executeRawUnsafe(`DELETE FROM "wallet_transactions" WHERE "id" = '${row.id}'`)).rejects.toThrow(
      /append-only/,
    );
    expect((await prisma.walletTransaction.findUniqueOrThrow({ where: { id: row.id } })).amountToman).toBe(BONUS);
  });
});
