/**
 * Phase 7 over the real HTTP pipeline: notifications produced by real business events
 * (sign-up, a verified payment, delivery, refund, review decision, staff broadcast), the
 * per-user list / unread badge / mark-read ownership, the mail delivery log with its honest
 * statuses and bounded retries, and the public contact inbox.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import request from "supertest";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { ApiErrorCode } from "@raderah/shared";
import { createTestApp, resetDb } from "../../test/app.helper.js";
import {
  anonymous,
  cookieHeader,
  createStaff,
  expectStatus,
  signInStudent,
  withSession,
  type Jar,
} from "../../test/http.helpers.js";
import { seedReferenceContent } from "../../prisma/seed/content.js";
import { FieldCipher } from "../crypto/index.js";
import { MailService } from "../mail/index.js";
import { PrismaService } from "../prisma/index.js";
import { RateLimitService } from "../ratelimit/index.js";
import { SettingsService } from "../settings/index.js";
import { OrdersService, PaymentsService, WalletService } from "../billing/index.js";
import type { PrincipalUser } from "../auth/principal.js";
import { MAIL_MAX_ATTEMPTS, NotificationsService } from "./index.js";

let app: NestExpressApplication;
let api: ReturnType<typeof request>;
let prisma: PrismaService;
let rl: RateLimitService;
let field: FieldCipher;
let mail: MailService;
let notifications: NotificationsService;

const COURSE = "car-electrical-system"; // published in the reference seed
const PRICE = 150_000;

const me = async (jar: Jar) =>
  (await api.get("/api/v1/auth/me").set("Cookie", cookieHeader(jar))).body.data.user.id as string;
const kindsOf = (userId: string) =>
  prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: "asc" } }).then((r) =>
    r.map((n) => n.kind),
  );
const giveEmail = (userId: string, email: string) =>
  prisma.user.update({ where: { id: userId }, data: { email: field.encrypt(email) } });
const mailLogs = (userId: string) =>
  prisma.mailLog.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });
/** makes a mail log row eligible for the retry job (it only looks at rows older than 2 min) */
const age = (id: string) =>
  prisma.mailLog.update({
    where: { id },
    data: { updatedAt: new Date(Date.now() - 3 * 60_000), claimedAt: null },
  });

/** opens and pays a gateway top-up through the fake gateway (callback → verify → settle) */
async function paidTopup(jar: Jar, amountToman: number) {
  const res = await withSession(api.post("/api/v1/payments"), jar).send({
    purpose: "WALLET_TOPUP",
    amountToman,
  });
  expectStatus(res, 200);
  const authority = (await prisma.payment.findUniqueOrThrow({ where: { id: res.body.data.payment.id } }))
    .authority!;
  expect((await api.get(`/api/v1/payments/fake/${authority}/pay`).redirects(1)).status).toBe(302);
  await notifications.idle();
}

/** a real staff principal (audit rows reference their actor) */
const staffActor = async (jar: Jar): Promise<PrincipalUser> => {
  const user = (await api.get("/api/v1/auth/me").set("Cookie", cookieHeader(jar))).body.data.user;
  return {
    sessionId: "test",
    userId: user.id,
    kind: "STAFF",
    role: user.role,
    status: "ACTIVE",
    fullName: user.fullName,
    mfaEnabled: true,
  };
};
/** test credit (bypasses the gateway; the purchase itself still runs the real wallet path) */
const walletCredit = (id: string, actor: PrincipalUser) =>
  app.get(WalletService).adjust(id, PRICE, "اعتبار آزمایشی", actor, {});
const kindsNow = (userId: string) => app.get(NotificationsService).idle().then(() => kindsOf(userId));

const contact = (body: Record<string, unknown>) =>
  anonymous(api.post("/api/v1/contact")).send({ name: "دانش‌آموز آزمایشی", subject: "سؤال دربارهٔ دوره", body: "این یک پیام آزمایشی با طول کافی است.", ...body });

beforeAll(async () => {
  app = await createTestApp();
  prisma = app.get(PrismaService);
  rl = app.get(RateLimitService);
  field = app.get(FieldCipher);
  mail = app.get(MailService);
  notifications = app.get(NotificationsService);
  api = request(app.getHttpServer());
  expect(app.get(PaymentsService).fake).not.toBeNull(); // the tests need the fake gateway
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetDb(prisma);
  await rl.clear();
  await seedReferenceContent(prisma);
  app.get(SettingsService).invalidateAll();
  app.get(PaymentsService).fake!.reset();
  await prisma.course.update({ where: { id: COURSE }, data: { price: PRICE } });
  jest.restoreAllMocks();
});

describe("learner list, unread badge and mark-read", () => {
  it("sign-up announces the welcome bonus once; lists are per user; only the owner can mark read", async () => {
    const a = await signInStudent(app, api, "09120000001");
    const aId = await me(a);
    await notifications.idle();
    expect(await kindsOf(aId)).toEqual(["WELCOME_BONUS"]);

    const list = await api.get("/api/v1/me/notifications").set("Cookie", cookieHeader(a));
    expectStatus(list, 200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({
      kind: "WELCOME_BONUS",
      link: "/dashboard",
      readAt: null,
      title: "هدیهٔ خوش‌آمدگویی به کیف پول اضافه شد",
    });
    expect(list.body.data[0].body).toContain("۵۰٬۰۰۰");
    expect(list.body.meta).toMatchObject({ total: 1, page: 1, pageSize: 20 });
    expect(
      (await api.get("/api/v1/me/notifications/unread-count").set("Cookie", cookieHeader(a))).body
        .data,
    ).toEqual({ unread: 1 });

    // opening the wallet again never announces the bonus twice
    await api.get("/api/v1/me/wallet").set("Cookie", cookieHeader(a));
    expect(await kindsOf(aId)).toEqual(["WELCOME_BONUS"]);

    // another learner sees only their own rows and cannot mark this one
    const b = await signInStudent(app, api, "09120000002");
    const bId = await me(b);
    await notifications.idle();
    expect(await kindsOf(bId)).toEqual(["WELCOME_BONUS"]);
    const bList = await api.get("/api/v1/me/notifications").set("Cookie", cookieHeader(b));
    expect(bList.body.data.map((n: { userId?: string; id: string }) => n.id)).not.toContain(
      list.body.data[0].id,
    );
    const foreign = await withSession(
      api.post(`/api/v1/me/notifications/${list.body.data[0].id}/read`),
      b,
    ).send({});
    expectStatus(foreign, 200);
    expect(foreign.body.data).toEqual({ read: false });
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: list.body.data[0].id } })).readAt).toBeNull();

    // the owner marks it read (idempotent), the badge follows, read-all reports what changed
    const read = await withSession(api.post(`/api/v1/me/notifications/${list.body.data[0].id}/read`), a).send({});
    expectStatus(read, 200);
    expect(read.body.data).toEqual({ read: true });
    expect(
      (await prisma.notification.findUniqueOrThrow({ where: { id: list.body.data[0].id } })).readAt,
    ).toBeInstanceOf(Date);
    expect(
      (await withSession(api.post(`/api/v1/me/notifications/${list.body.data[0].id}/read`), a).send({})).body.data,
    ).toEqual({ read: false });
    expect(
      (await api.get("/api/v1/me/notifications/unread-count").set("Cookie", cookieHeader(a))).body.data,
    ).toEqual({ unread: 0 });
    expect(
      (await api.get("/api/v1/me/notifications?unreadOnly=true").set("Cookie", cookieHeader(a))).body.meta.total,
    ).toBe(0);
    expect(
      (await withSession(api.post("/api/v1/me/notifications/read-all"), a).send({})).body.data,
    ).toEqual({ count: 0 });

    await prisma.notification.createMany({
      data: [
        { userId: aId, kind: "ADMIN", title: "پیام یک", body: "بدنهٔ پیام آزمایشی" },
        { userId: aId, kind: "ADMIN", title: "پیام دو", body: "بدنهٔ پیام آزمایشی" },
      ],
    });
    expect(
      (await api.get("/api/v1/me/notifications/unread-count").set("Cookie", cookieHeader(a))).body.data,
    ).toEqual({ unread: 2 });
    expect(
      (await withSession(api.post("/api/v1/me/notifications/read-all"), a).send({})).body.data,
    ).toEqual({ count: 2 });
    expect(await prisma.notification.count({ where: { userId: aId, readAt: null } })).toBe(0);

    // anonymous: no list; a bad query is a validation error
    expect((await api.get("/api/v1/me/notifications")).status).toBe(401);
    expect((await api.get("/api/v1/me/notifications/unread-count")).status).toBe(401);
    expect(
      (await api.get("/api/v1/me/notifications?unreadOnly=maybe").set("Cookie", cookieHeader(a))).status,
    ).toBe(400);
    // an unknown id changes nothing; a malformed one is rejected before it reaches the service
    expect(
      (await withSession(api.post("/api/v1/me/notifications/unknown/read"), a).send({})).body.data,
    ).toEqual({ read: false });
    expect(
      (await withSession(api.post(`/api/v1/me/notifications/${"x".repeat(27)}/read`), a).send({})).status,
    ).toBe(400);
  });
});

describe("notifications produced by business events", () => {
  it("a verified top-up, a delivered wallet purchase and its refund each announce exactly once", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const id = await me(student);
    await notifications.idle();
    await giveEmail(id, "learner@example.com");
    const admin = await createStaff(app, api, "finance@example.com", "SUPER_ADMIN");
    const actor = await staffActor(admin);

    // gateway payment: announced only after the gateway verification settled it
    await paidTopup(student, 20_000);
    expect(await kindsOf(id)).toEqual(["WELCOME_BONUS", "PAYMENT_PAID"]);
    const paidNote = await prisma.notification.findFirstOrThrow({ where: { userId: id, kind: "PAYMENT_PAID" } });
    expect(paidNote.title).toBe("کیف پول شما شارژ شد");
    expect(paidNote.body).toContain("۲۰٬۰۰۰");
    expect(paidNote.link).toBe("/dashboard");
    // a repeat callback / status check re-delivers nothing new
    const paidIds = (await prisma.payment.findMany({ where: { userId: id, status: "PAID" } })).map((p) => p.id);
    for (const pid of paidIds) await app.get(PaymentsService).adminCheck(pid, actor, {});
    expect((await kindsNow(id))).toEqual(["WELCOME_BONUS", "PAYMENT_PAID"]);

    // the e-mail for the top-up went out (console provider confirms) and is logged masked
    let logs = await mailLogs(id);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ notificationId: paidNote.id, status: "SENT", attempts: 1, error: null });
    expect(logs[0]!.sentAt).toBeInstanceOf(Date);
    // the address is sealed at rest and shown masked to staff
    expect(logs[0]!.toEnc).not.toContain("learner@example.com");
    const mailView = await withSession(api.get("/api/v1/admin/mail?status=SENT"), admin);
    expectStatus(mailView, 200);
    expect(mailView.body.data).toHaveLength(1);
    expect(mailView.body.data[0]).toMatchObject({ to: "l***r@example.com", userId: id });
    expect(JSON.stringify(mailView.body)).not.toContain("learner@example.com");

    // wallet purchase → delivered → announced once, with mail
    await walletCredit(id, actor);
    const order = (await withSession(api.post("/api/v1/me/orders"), student).send({ courseIds: [COURSE] }))
      .body.data as { id: string };
    await withSession(api.post(`/api/v1/me/orders/${order.id}/pay`), student).send({});
    await notifications.idle();
    expect(await kindsOf(id)).toEqual(["WELCOME_BONUS", "PAYMENT_PAID", "ORDER_DELIVERED"]);
    const delivered = await prisma.notification.findFirstOrThrow({ where: { userId: id, kind: "ORDER_DELIVERED" } });
    const course = await prisma.course.findUniqueOrThrow({ where: { id: COURSE } });
    expect(delivered.body).toContain(`«${course.title}»`);
    logs = await mailLogs(id);
    expect(logs.map((l) => l.notificationId)).toEqual([paidNote.id, delivered.id]);

    // the reconciliation repair must not announce the same order again
    const orders = app.get(OrdersService);
    const paidOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(await orders.deliver(paidOrder)).toBe(true);
    await orders.notifyDelivered(paidOrder); // the repair path: already announced since the payment
    expect(await orders.deliverPending()).toBe(0);
    expect(await kindsNow(id)).toEqual(["WELCOME_BONUS", "PAYMENT_PAID", "ORDER_DELIVERED"]);
    expect(await prisma.notification.count({ where: { userId: id, kind: "ORDER_DELIVERED" } })).toBe(1);

    // refund → announced with the method, no access left
    const refunded = await withSession(api.post(`/api/v1/admin/orders/${order.id}/refund`), admin).send({
      method: "WALLET",
      note: "درخواست دانش‌آموز",
    });
    expectStatus(refunded, 200);
    await notifications.idle();
    const refundNote = await prisma.notification.findFirstOrThrow({ where: { userId: id, kind: "REFUND" } });
    expect(refundNote.title).toBe("سفارش شما استرداد شد");
    expect(refundNote.body).toContain("به کیف پول شما");
    expect(refundNote.link).toBe("/me/invoices");
    expect(refundNote.body).not.toContain("درخواست دانش‌آموز"); // the staff note is not for the learner

    // a learner without an e-mail address gets in-app rows only (nothing to log, nothing claimed)
    const other = await signInStudent(app, api, "09120000002");
    const otherId = await me(other);
    await notifications.idle();
    await walletCredit(otherId, actor);
    const o2 = (await withSession(api.post("/api/v1/me/orders"), other).send({ courseIds: [COURSE] }))
      .body.data as { id: string };
    await withSession(api.post(`/api/v1/me/orders/${o2.id}/pay`), other).send({});
    await notifications.idle();
    expect(await kindsOf(otherId)).toEqual(["WELCOME_BONUS", "ORDER_DELIVERED"]);
    // a repair of a delivered order that was announced sends nothing new either
    expect(await app.get(OrdersService).deliverPending()).toBe(0);
    expect(await prisma.notification.count({ where: { userId: otherId, kind: "ORDER_DELIVERED" } })).toBe(1);
    expect(await prisma.mailLog.count({ where: { userId: otherId } })).toBe(0);
  });

  it("a failed or cancelled payment announces nothing", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const id = await me(student);
    await notifications.idle();
    const res = await withSession(api.post("/api/v1/payments"), student).send({ purpose: "WALLET_TOPUP", amountToman: 20_000 });
    const authority = (await prisma.payment.findUniqueOrThrow({ where: { id: res.body.data.payment.id } }))!.authority!;
    expect((await api.get(`/api/v1/payments/fake/${authority}/cancel`).redirects(1)).status).toBe(302);
    await notifications.idle();
    expect(await kindsOf(id)).toEqual(["WELCOME_BONUS"]);
    expect(await prisma.mailLog.count()).toBe(0);
  });

  it("a review decision tells the author what was decided and why", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const id = await me(student);
    await notifications.idle();
    await prisma.enrollment.create({ data: { userId: id, courseId: COURSE, source: "MANUAL" } });
    const editor = await createStaff(app, api, "editor@example.com", "EDITOR");
    const saved = await withSession(api.post(`/api/v1/courses/${COURSE}/reviews`), student).send({
      rating: 4,
      comment: "محتوای دوره جامع و مثال‌های کاربردی خوبی داشت.",
    });
    expectStatus(saved, 200);
    const reviewId = (await prisma.review.findFirstOrThrow({ where: { userId: id } })).id;

    const approved = await withSession(api.patch(`/api/v1/admin/reviews/${reviewId}`), editor).send({
      status: "APPROVED",
    });
    expectStatus(approved, 200);
    await notifications.idle();
    let note = await prisma.notification.findFirstOrThrow({ where: { userId: id, kind: "REVIEW_DECIDED" } });
    expect(note.title).toBe("نظر شما تأیید شد");
    expect(note.body).toContain("تأیید و در صفحهٔ دوره منتشر شد");

    // rejected needs a reason, which the learner gets to see
    const rejected = await withSession(api.patch(`/api/v1/admin/reviews/${reviewId}`), editor).send({
      status: "REJECTED",
    });
    expectStatus(rejected, 400);
    await withSession(api.patch(`/api/v1/admin/reviews/${reviewId}`), editor).send({
      status: "REJECTED",
      reason: "نظر باید فقط دربارهٔ خود دوره باشد",
    });
    await notifications.idle();
    note = await prisma.notification.findFirstOrThrow({
      where: { userId: id, kind: "REVIEW_DECIDED" },
      orderBy: { createdAt: "desc" },
    });
    expect(note.title).toBe("نظر شما تأیید نشد");
    expect(note.body).toContain("نظر باید فقط دربارهٔ خود دوره باشد");
    expect(await prisma.mailLog.count({ where: { userId: id } })).toBe(0); // no address → no mail
  });
});

describe("mail delivery log", () => {
  it("logs FAILED honestly, retries up to the limit only when due, and never shows the full address", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const id = await me(student);
    await notifications.idle();
    await giveEmail(id, "someone@example.com");

    const spy = jest.spyOn(mail, "send");
    spy.mockResolvedValueOnce({ provider: "smtp", status: "FAILED", error: "smtp down" } as never);
    await paidTopup(student, 20_000);
    let [log] = await mailLogs(id);
    expect(log).toMatchObject({ status: "FAILED", attempts: 1, error: "smtp down", sentAt: null });

    // not due yet
    expect(await notifications.retryMail()).toEqual({ retried: 0 });
    expect((await mailLogs(id))[0]!.attempts).toBe(1);

    // due → second failure (a throwing provider is logged the same way)
    await age(log!.id);
    spy.mockImplementationOnce(() => Promise.reject(new Error("connection refused")));
    expect(await notifications.retryMail()).toEqual({ retried: 1 });
    [log] = await mailLogs(id);
    expect(log).toMatchObject({ status: "FAILED", attempts: 2, error: "connection refused", sentAt: null });

    // due → delivered: SENT only now, with the timestamp
    await age(log!.id);
    expect(await notifications.retryMail()).toEqual({ retried: 1 });
    [log] = await mailLogs(id);
    expect(log).toMatchObject({ status: "SENT", attempts: 3, error: null });
    expect(log!.sentAt).toBeInstanceOf(Date);
    expect(JSON.stringify(log)).not.toContain("someone@example.com");

    // a SENT row is never picked up again
    await age(log!.id);
    expect(await notifications.retryMail()).toEqual({ retried: 0 });

    // exhausted rows stay FAILED for good
    spy.mockResolvedValue({ provider: "smtp", status: "FAILED", error: "mailbox full" } as never);
    await paidTopup(student, 20_000);
    await prisma.mailLog.updateMany({ where: { userId: id, status: "FAILED" }, data: { attempts: MAIL_MAX_ATTEMPTS } });
    const failedIds = (await prisma.mailLog.findMany({ where: { userId: id, status: "FAILED" } })).map((l) => l.id);
    expect(failedIds).toHaveLength(1);
    await age(failedIds[0]!);
    expect(await notifications.retryMail()).toEqual({ retried: 0 });
    expect((await mailLogs(id)).find((l) => l.id === failedIds[0])).toMatchObject({ attempts: MAIL_MAX_ATTEMPTS, status: "FAILED" });
  });

  it("staff see the mail log filtered by status; learners and editors cannot", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const id = await me(student);
    await notifications.idle();
    await giveEmail(id, "staff-view@example.com");
    await paidTopup(student, 20_000);
    const editor = await createStaff(app, api, "ed@example.com", "EDITOR");
    const admin = await createStaff(app, api, "admin@example.com", "ADMIN");

    const res = await withSession(api.get("/api/v1/admin/mail?status=SENT"), admin);
    expectStatus(res, 200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({ to: "s***w@example.com", status: "SENT", userId: id });
    expect(JSON.stringify(res.body)).not.toContain("staff-view@example.com");
    expect((await withSession(api.get("/api/v1/admin/mail?status=FAILED"), admin)).body.data).toEqual([]);
    expect((await withSession(api.get("/api/v1/admin/mail?status=KNOWN"), admin)).status).toBe(400);
    expect((await withSession(api.get("/api/v1/admin/mail"), editor)).status).toBe(403);
    expect((await withSession(api.get("/api/v1/admin/mail"), student)).status).toBe(403);
    expect((await api.get("/api/v1/admin/mail")).status).toBe(401);
  });
});

describe("staff broadcast", () => {
  it("reaches every active student, or one course's learners, once each; audited; validated", async () => {
    const a = await signInStudent(app, api, "09120000001");
    const aId = await me(a);
    const b = await signInStudent(app, api, "09120000002");
    const bId = await me(b);
    const suspended = await me(await signInStudent(app, api, "09120000003"));
    await prisma.user.update({ where: { id: suspended }, data: { status: "SUSPENDED" } });
    await prisma.enrollment.create({ data: { userId: bId, courseId: COURSE, source: "MANUAL" } });
    await giveEmail(aId, "broadcast@example.com"); // only one recipient has an address
    await notifications.idle();
    const root = await createStaff(app, api, "root@example.com", "SUPER_ADMIN");
    const admin = await createStaff(app, api, "admin@example.com", "ADMIN");
    const editor = await createStaff(app, api, "editor@example.com", "EDITOR");

    const message = { title: "جلسهٔ رفع اشکال این هفته", body: "جلسهٔ رفع اشکال روز پنج‌شنبه ساعت ۱۸ برگزار می‌شود.", link: "/dashboard" };
    const all = await withSession(api.post("/api/v1/admin/notifications"), admin).send({ ...message, audience: "ALL_STUDENTS" });
    expectStatus(all, 200);
    expect(all.body.data).toEqual({ recipients: 2, emailed: false });
    expect((await prisma.notification.findMany({ where: { kind: "ADMIN" } })).map((n) => n.userId).sort()).toEqual(
      [aId, bId].sort(),
    );
    expect(await prisma.notification.count({ where: { userId: suspended, kind: "ADMIN" } })).toBe(0); // only active students
    expect(await prisma.notification.count({ where: { kind: "ADMIN", title: { contains: "جلسه" }, link: "/dashboard" } })).toBe(2);
    // staff never broadcast to themselves
    expect(await prisma.notification.count({ where: { kind: "ADMIN" } })).toBe(2);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "notifications.broadcast" } });
    expect(audit.metadata).toMatchObject({ audience: "ALL_STUDENTS", recipients: 2, email: false, courseId: null });

    const enrolled = await withSession(api.post("/api/v1/admin/notifications"), root).send({
      ...message,
      audience: "ENROLLED",
      courseId: COURSE,
    });
    expectStatus(enrolled, 200);
    expect(enrolled.body.data).toEqual({ recipients: 1, emailed: false });
    expect((await prisma.notification.count({ where: { kind: "ADMIN" } }))).toBe(3);

    // optional e-mail goes out in the background, only to those with an address, each attempt logged
    const withMail = await withSession(api.post("/api/v1/admin/notifications"), admin).send({
      ...message,
      audience: "ALL_STUDENTS",
      email: true,
    });
    expectStatus(withMail, 200);
    expect(withMail.body.data).toEqual({ recipients: 2, emailed: true });
    // the delivery rows are written before the request returns: a restart loses nothing
    expect(await prisma.mailLog.count({ where: { userId: aId } })).toBe(1);
    await notifications.idle();
    const logs = await prisma.mailLog.findMany({ where: { userId: { in: [aId, bId] } } });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ userId: aId, status: "SENT", attempts: 1 });
    expect(field.decrypt(logs[0]!.toEnc)).toBe("broadcast@example.com"); // sealed at rest
    const mailView = await withSession(api.get("/api/v1/admin/mail"), admin);
    expect(mailView.body.data.map((m: { to: string }) => m.to)).toEqual(["b***t@example.com"]);
    expect(audit.metadata).toMatchObject({ email: false }); // unchanged, the earlier row

    // staff lists show who received what
    const listed = await withSession(api.get("/api/v1/admin/notifications?kind=ADMIN"), editor);
    expect(listed.status).toBe(403);
    const adminList = await withSession(api.get("/api/v1/admin/notifications?kind=ADMIN"), admin);
    expectStatus(adminList, 200);
    expect(adminList.body.data).toHaveLength(5);
    expect(adminList.body.data[0]).toMatchObject({ kind: "ADMIN", userName: expect.any(String), userId: expect.any(String) });
    expect((await withSession(api.get("/api/v1/admin/notifications?kind=MAYBE"), admin)).status).toBe(400);

    // validation and authorization
    for (const bad of [
      { audience: "ENROLLED" }, // courseId required
      { audience: "ENROLLED", courseId: COURSE, link: "https://evil.example/x" },
      { audience: "ALL_STUDENTS", link: "//evil.example" },
      { audience: "ALL_STUDENTS", title: "x" },
      { audience: "ALL_STUDENTS", body: "کوتاه" },
      { audience: "EVERYONE" },
    ])
      expect((await withSession(api.post("/api/v1/admin/notifications"), admin).send({ ...message, ...bad })).status).toBe(400);
    expect((await withSession(api.post("/api/v1/admin/notifications"), editor).send({ ...message, audience: "ALL_STUDENTS" })).status).toBe(403);
    expect((await withSession(api.post("/api/v1/admin/notifications"), a).send({ ...message, audience: "ALL_STUDENTS" })).status).toBe(403);
    expect((await anonymous(api.post("/api/v1/admin/notifications")).send({ ...message, audience: "ALL_STUDENTS" })).status).toBe(401);
    expect(await prisma.notification.count({ where: { kind: "ADMIN" } })).toBe(5);
  });
});

describe("mail delivery under concurrency", () => {
  it("a retry claims its rows: a row picked twice is sent once", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const id = await me(student);
    await notifications.idle();
    await giveEmail(id, "claim@example.com");
    const spy = jest.spyOn(mail, "send");
    spy.mockResolvedValue({ provider: "smtp", status: "FAILED", error: "smtp down" } as never);
    await paidTopup(student, 20_000);
    const [log] = await mailLogs(id);
    await age(log!.id);
    // the "other replica" claims the row first (its updatedAt moves) → this instance must skip it
    await prisma.mailLog.update({ where: { id: log!.id }, data: { updatedAt: new Date() } });
    expect(await notifications.retryMail()).toEqual({ retried: 0 });
    expect(spy).toHaveBeenCalledTimes(1); // only the original attempt, no second send
    expect((await mailLogs(id))[0]!.attempts).toBe(1);
    // the other instance finishes it: SENT rows are never picked up again
    await prisma.mailLog.update({ where: { id: log!.id }, data: { status: "SENT", sentAt: new Date(), error: null } });
    await age(log!.id);
    expect(await notifications.retryMail()).toEqual({ retried: 0 });
  });
});

describe("contact inbox", () => {
  it("accepts a public message (sealed at rest), rate limits per IP, and staff triage it with audit", async () => {
    const ok = await contact({ email: "Person@Example.com", phone: "0912 000-0001" });
    expectStatus(ok, 200);
    expect(ok.body.data).toEqual({ accepted: true });
    const row = await prisma.contactMessage.findFirstOrThrow();
    expect(row.emailEnc).not.toContain("Person@Example.com");
    expect(field.decrypt(row.emailEnc!)).toBe("person@example.com");
    expect(field.decrypt(row.phoneEnc!)).toBe("+989120000001");
    expect(row).toMatchObject({ status: "NEW", readAt: null, subject: "سؤال دربارهٔ دوره" });

    // a second one from the same IP is fine, the sixth within the hour is not
    for (let i = 0; i < 4; i++) expectStatus(await contact({ phone: "09120000002" }), 200);
    const limited = await contact({ email: "again@example.com" });
    expectStatus(limited, 429);
    expect(limited.body.error.code).toBe(ApiErrorCode.RATE_LIMITED);
    expect(limited.body.error.details.retryAfterSeconds).toBeGreaterThan(0);
    expect(await prisma.contactMessage.count()).toBe(5);
    await rl.clear();

    // validation: one contact channel is required, nothing is stored on error
    for (const bad of [
      { email: undefined, phone: undefined },
      { email: "not-an-email" },
      { phone: "12345" },
      { body: "کوتاه" },
      { name: "x" },
      { subject: "x" },
    ])
      expect((await contact(bad)).status).toBe(400);
    expect(await prisma.contactMessage.count()).toBe(5);

    // staff inbox (editors too), the learner cannot
    const editor = await createStaff(app, api, "ed@example.com", "EDITOR");
    const inbox = await withSession(api.get("/api/v1/admin/messages?status=NEW"), editor);
    expectStatus(inbox, 200);
    expect(inbox.body.meta.total).toBe(5);
    const mine = inbox.body.data.find((m: { email: string | null }) => m.email === "person@example.com");
    expect(mine).toMatchObject({ phone: "+989120000001", status: "NEW", readAt: null, name: "دانش‌آموز آزمایشی" });
    expect((await withSession(api.get("/api/v1/admin/messages?q=ناموجود"), editor)).body.meta.total).toBe(0);
    const student = await signInStudent(app, api, "09120000005");
    expect((await withSession(api.get("/api/v1/admin/messages"), student)).status).toBe(403);
    expect((await api.get("/api/v1/admin/messages")).status).toBe(401);

    // triage: read → archived, every change audited with its actor
    const changed = await withSession(api.patch(`/api/v1/admin/messages/${mine.id}`), editor).send({ status: "READ" });
    expectStatus(changed, 200);
    expect(changed.body.data).toMatchObject({ id: mine.id, status: "READ" });
    expect(changed.body.data.readAt).toEqual(expect.any(String));
    expect((await withSession(api.get("/api/v1/admin/messages?status=READ"), editor)).body.meta.total).toBe(1);
    expect(
      (await withSession(api.get("/api/v1/admin/messages?status=NEW"), editor)).body.meta.total,
    ).toBe(4);
    expect(
      await prisma.auditLog.count({ where: { action: "contact.message_status_changed", entityId: mine.id } }),
    ).toBe(1);
    expect((await withSession(api.patch(`/api/v1/admin/messages/${mine.id}`), editor).send({ status: "DONE" })).status).toBe(400);
    expect((await withSession(api.patch("/api/v1/admin/messages/unknown"), editor).send({ status: "READ" })).status).toBe(404);
  });
});

