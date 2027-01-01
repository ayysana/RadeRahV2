/**
 * Phase 2 over the real HTTP pipeline (PostgreSQL + Redis): catalog visibility, enrolment,
 * server-computed progress, moderated reviews and staff content management.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import { ApiErrorCode } from "@raderah/shared";
import request from "supertest";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { createTestApp, resetDb } from "../../test/app.helper.js";
import { anonymous, cookieHeader, createStaff, expectStatus, signInStudent, withSession, type Jar } from "../../test/http.helpers.js";
import { seedReferenceContent } from "../../prisma/seed/content.js";
import { OrdersService } from "../billing/index.js";
import { AuditService } from "../audit/index.js";
import { PrismaService } from "../prisma/index.js";
import { RateLimitService } from "../ratelimit/index.js";
import { NotificationsService } from "../notifications/index.js";

let app: NestExpressApplication;
let api: ReturnType<typeof request>;
let prisma: PrismaService;
let rl: RateLimitService;

const COURSE_A = "car-electrical-system"; // elec.auto
const COURSE_B = "car-powertrain-system"; // mech.auto

beforeAll(async () => {
  app = await createTestApp();
  prisma = app.get(PrismaService);
  rl = app.get(RateLimitService);
  api = request(app.getHttpServer());
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetDb(prisma);
  await rl.clear();
  await seedReferenceContent(prisma);
});

async function giveItems(courseId = COURSE_A, count = 2, durationSec = 1000) {
  return Promise.all(
    Array.from({ length: count }, (_, k) =>
      prisma.courseItem.create({ data: { courseId, title: `جلسهٔ ${k + 1}`, durationSec, sortOrder: k * 10, isPublished: true } }),
    ),
  );
}

describe("catalog (public)", () => {
  it("serves the approved reference content: 7 majors, 35 categories, 2 published courses", async () => {
    const res = await api.get("/api/v1/catalog");
    expectStatus(res, 200);
    const { majors, courses } = res.body.data;
    expect(majors).toHaveLength(7);
    // 33 branches + «سایر حوزه‌های مرتبط» under برق and کامپیوتر (content update 2026-12-31)
    expect(majors.reduce((s: number, m: { cats: unknown[] }) => s + m.cats.length, 0)).toBe(35);
    expect(majors.find((m: { id: string }) => m.id === "elec").cats.at(-1)).toMatchObject({ slug: "misc", title: "سایر حوزه‌های مرتبط", courseCount: 0 });
    expect(majors.find((m: { id: string }) => m.id === "mech").cats.map((c: { slug: string }) => c.slug)).toEqual(
      expect.arrayContaining(["auto", "prop", "oilgas", "petro", "misc"]),
    );
    expect(majors.map((m: { id: string }) => m.id)).toEqual(["comp", "elec", "mech", "ind", "civ", "chem", "other"]);
    expect(courses).toHaveLength(2);
    const elec = majors.find((m: { id: string }) => m.id === "elec");
    expect(elec.cats[0]).toMatchObject({ slug: "auto", courseCount: 1 });
    expect(courses.find((c: { id: string }) => c.id === COURSE_A)).toMatchObject({
      majorId: "elec",
      catId: "auto",
      title: "آشنایی با کلیات سیستم برقی خودرو",
      hours: 40,
      instructor: "مهندس رمضانی",
      price: 0,
      status: "PUBLISHED",
      ratingAvg: 0,
      ratingCount: 0,
      studentCount: 0,
      enrollment: null,
      outcomes: expect.arrayContaining(["آشنایی با اجزای اصلی سیستم برقی خودرو: باتری، دینام و سیستم شارژ"]),
    });
  });

  it("hides drafts, archived and inactive-parent courses from the public catalog", async () => {
    await prisma.course.create({
      data: { id: "draft-course", majorId: "comp", categoryId: "comp.ai", title: "Draft", instructor: "", instructorBio: "", provider: "", certificate: "", platform: "", intro: "", status: "DRAFT" },
    });
    await prisma.course.update({ where: { id: COURSE_B }, data: { status: "ARCHIVED" } });
    await prisma.category.update({ where: { id: "elec.power" }, data: { isActive: false } });
    const catalog = (await api.get("/api/v1/catalog")).body.data;
    expect(catalog.courses.map((c: { id: string }) => c.id)).toEqual([COURSE_A]);
    expect((await api.get("/api/v1/courses/draft-course")).status).toBe(404);
    expect((await api.get(`/api/v1/courses/${COURSE_B}`)).status).toBe(404);
    const elec = catalog.majors.find((m: { id: string }) => m.id === "elec");
    expect(elec.cats.map((c: { slug: string }) => c.slug)).not.toContain("power"); // inactive category hidden
    const search = await api.get("/api/v1/search?q=پیشران");
    expect(search.body.data).toEqual([]); // archived course is not searchable
    expect((await api.get("/api/v1/search?q=برقی")).body.data[0].id).toBe(COURSE_A);
    expect((await api.get("/api/v1/search?q=x")).body.data).toEqual([]); // too short → no results, no error
  });

  it("course detail shows approved ratings and the caller's enrolment only for that caller", async () => {
    const student = await signInStudent(app, api, "09120000001");
    await withSession(api.post(`/api/v1/courses/${COURSE_A}/enroll`), student).send({});
    const user = await prisma.user.findFirstOrThrow();
    await prisma.review.create({ data: { userId: user.id, courseId: COURSE_A, rating: 4, comment: "خوب بود", status: "APPROVED" } });
    await prisma.review.create({ data: { userId: user.id, courseId: COURSE_B, rating: 1, comment: "نظر تاییدنشده", status: "PENDING" } });

    const anonymousDetail = (await api.get(`/api/v1/courses/${COURSE_A}`)).body.data;
    expect(anonymousDetail).toMatchObject({ ratingAvg: 4, ratingCount: 1, studentCount: 1, enrollment: null });
    const mine = (await api.get(`/api/v1/courses/${COURSE_A}`).set("Cookie", cookieHeader(student))).body.data;
    expect(mine.enrollment).toMatchObject({ status: "ACTIVE", progressPct: 0 });
    const other = (await api.get(`/api/v1/courses/${COURSE_B}`).set("Cookie", cookieHeader(student))).body.data;
    expect(other).toMatchObject({ ratingAvg: 0, ratingCount: 0, enrollment: null });

    const reviews = await api.get(`/api/v1/courses/${COURSE_A}/reviews`);
    expect(reviews.body.data).toHaveLength(1);
    expect(reviews.body.data[0]).toMatchObject({ rating: 4, comment: "خوب بود", userName: expect.any(String) });
    expect(reviews.body.data[0]).not.toHaveProperty("userId");
    expect((await api.get(`/api/v1/courses/${COURSE_B}/reviews`)).body.data).toEqual([]);
    expect((await api.get("/api/v1/courses/nope/reviews")).status).toBe(404);
  });
});

describe("enrolment", () => {
  it("enrols a student idempotently, lists the course with items and lets them cancel + re-join", async () => {
    const student = await signInStudent(app, api, "09120000001");
    await giveItems(COURSE_A, 2);
    const first = await withSession(api.post(`/api/v1/courses/${COURSE_A}/enroll`), student).send({});
    expectStatus(first, 200);
    expect(first.body.data).toMatchObject({ courseId: COURSE_A, status: "ACTIVE", source: "MANUAL", progressPct: 0, course: { title: "آشنایی با کلیات سیستم برقی خودرو" } });
    expect(first.body.data.items).toHaveLength(2);
    const again = await withSession(api.post(`/api/v1/courses/${COURSE_A}/enroll`), student).send({});
    expectStatus(again, 200);
    expect(again.body.data.id).toBe(first.body.data.id);
    expect(await prisma.enrollment.count()).toBe(1);

    const list = await api.get("/api/v1/me/enrollments").set("Cookie", cookieHeader(student));
    expect(list.body.data).toHaveLength(1);
    const overview = await api.get("/api/v1/me/overview").set("Cookie", cookieHeader(student));
    expect(overview.body.data).toMatchObject({ enrollments: 1, completed: 0, avgProgress: 0, reviews: 0, recent: expect.arrayContaining([expect.objectContaining({ courseId: COURSE_A })]) });

    expectStatus(await withSession(api.delete(`/api/v1/me/enrollments/${COURSE_A}`), student).send(), 200);
    expect((await prisma.enrollment.findFirstOrThrow()).status).toBe("CANCELLED");
    expect((await api.get("/api/v1/me/overview").set("Cookie", cookieHeader(student))).body.data.enrollments).toBe(0);
    const rejoin = await withSession(api.post(`/api/v1/courses/${COURSE_A}/enroll`), student).send({});
    expect(rejoin.body.data.status).toBe("ACTIVE");
    expect(await prisma.enrollment.count()).toBe(1);
  });

  it("is refused for anonymous callers, staff, unknown courses and paid courses (until checkout exists)", async () => {
    expect((await anonymous(api.post(`/api/v1/courses/${COURSE_A}/enroll`)).send({})).status).toBe(401);
    const admin = await createStaff(app, api, "adm@example.com", "ADMIN");
    expect((await withSession(api.post(`/api/v1/courses/${COURSE_A}/enroll`), admin).send({})).status).toBe(403);
    const student = await signInStudent(app, api, "09120000002");
    expect((await withSession(api.post("/api/v1/courses/nope/enroll"), student).send({})).status).toBe(404);
    await prisma.course.update({ where: { id: COURSE_A }, data: { price: 250_000 } });
    const paid = await withSession(api.post(`/api/v1/courses/${COURSE_A}/enroll`), student).send({});
    expect(paid.status).toBe(402);
    expect(paid.body.error.code).toBe(ApiErrorCode.PAYMENT_REQUIRED);
    expect(await prisma.enrollment.count()).toBe(0);
  });
});

describe("progress", () => {
  it("is computed server-side: presence ceiling, capped gaps, clamped positions, 90 % completion, permanent completion, course completion", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const items = await giveItems(COURSE_A, 2, 1000);
    await withSession(api.post(`/api/v1/courses/${COURSE_A}/enroll`), student).send({});

    const p = (itemId: string, positionSec: number) => withSession(api.put(`/api/v1/me/items/${itemId}/progress`), student).send({ positionSec });
    const me = (await api.get("/api/v1/auth/me").set("Cookie", cookieHeader(student))).body.data.user.id as string;
    // simulates `seconds` of presence (the learner's page kept reporting): the server's presence counters
    const present = (itemId: string, seconds: number) =>
      prisma.courseItemProgress.update({ where: { userId_itemId: { userId: me, itemId } }, data: { accumulatedSec: seconds, lastReportAt: new Date() } });

    // opening the lesson starts the clock: the first report is 0
    expectStatus(await p(items[0]!.id, 0), 200);
    // no time was spent: a "watched to the end" claim posted at once is capped by the presence clock (+15 s grace)
    expect((await p(items[0]!.id, 50_000)).body.data).toMatchObject({ itemCompleted: false, progressPct: 0 });
    let row = await prisma.courseItemProgress.findFirstOrThrow();
    expect(row).toMatchObject({ positionSec: 15, maxPositionSec: 15, completedAt: null, accumulatedSec: 0 });
    expect(row.openedAt).not.toBeNull();
    // a long pause (the page was closed for an hour) earns at most the gap cap, however long it lasted
    await prisma.courseItemProgress.updateMany({ data: { lastReportAt: new Date(Date.now() - 3_600_000) } });
    expect((await p(items[0]!.id, 50_000)).body.data.itemCompleted).toBe(false);
    expect((await prisma.courseItemProgress.findFirstOrThrow()).maxPositionSec).toBe(75); // 60 s cap + 15 s grace

    // after 10 minutes of presence a position of 500 s is accepted
    await present(items[0]!.id, 600);
    expect((await p(items[0]!.id, 500)).body.data.itemCompleted).toBe(false);
    row = await prisma.courseItemProgress.findFirstOrThrow();
    expect(row).toMatchObject({ positionSec: 500, maxPositionSec: 500 }); // furthest point kept
    expect((await p(items[0]!.id, 50_000)).body.data.itemCompleted).toBe(false);
    expect((await prisma.courseItemProgress.findFirstOrThrow()).maxPositionSec).toBe(615); // bounded by presence, not by the claim

    // after the whole duration a credible end position completes; beyond the end it is clamped (+15 s) but not trusted
    await present(items[0]!.id, 1000);
    expect((await p(items[0]!.id, 50_000)).body.data.itemCompleted).toBe(false);
    expect(await prisma.courseItemProgress.findFirstOrThrow()).toMatchObject({ positionSec: 1015, maxPositionSec: 1015, completedAt: null });
    expect((await p(items[0]!.id, 910)).body.data).toMatchObject({ itemCompleted: true, progressPct: 50, completed: false });
    expect((await prisma.courseItemProgress.findFirstOrThrow()).completedAt).not.toBeNull();
    expect((await p(items[0]!.id, 10)).body.data.itemCompleted).toBe(false); // re-watching never un-completes…
    expect((await prisma.courseItemProgress.findFirstOrThrow()).completedAt).not.toBeNull(); // …and the record keeps it

    // a second lesson needs its own presence
    expect((await p(items[1]!.id, 1000)).body.data.itemCompleted).toBe(false);
    await present(items[1]!.id, 1000);
    expect((await p(items[1]!.id, 1000)).body.data).toMatchObject({ itemCompleted: true, progressPct: 100, completed: true });
    const enrollment = await prisma.enrollment.findFirstOrThrow();
    expect(enrollment).toMatchObject({ status: "COMPLETED", progressPct: 100 });
    expect(enrollment.completedAt).not.toBeNull();
    expect(enrollment.lastActivityAt).not.toBeNull();

    // an item without a duration (file / quiz / external session) is done once the learner opens it
    const file = await prisma.courseItem.create({ data: { courseId: COURSE_A, title: "فایل تمرین", kind: "FILE", durationSec: 0, externalUrl: "https://example.com/tamrin.pdf", sortOrder: 50, isPublished: true } });
    // the percentage is recomputed on the next progress report (a published item alone does not rewrite history)
    expect((await p(file.id, 0)).body.data).toMatchObject({ itemCompleted: true, progressPct: 100, completed: true });
    expect(await prisma.courseItemProgress.findFirstOrThrow({ where: { itemId: file.id } })).toMatchObject({ positionSec: 0, completedAt: expect.any(Date) });

    const mine = await api.get("/api/v1/me/enrollments").set("Cookie", cookieHeader(student));
    expect(mine.body.data[0]).toMatchObject({ status: "COMPLETED", progressPct: 100, items: expect.arrayContaining([expect.objectContaining({ progress: expect.objectContaining({ completedAt: expect.any(String) }) })]) });
    expect((await api.get("/api/v1/me/overview").set("Cookie", cookieHeader(student))).body.data).toMatchObject({ completed: 1, avgProgress: 100 });
  });

  it("needs an active enrolment on the course the item belongs to", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const items = await giveItems(COURSE_A, 1);
    expect((await withSession(api.put(`/api/v1/me/items/${items[0]!.id}/progress`), student).send({ positionSec: 10 })).status).toBe(403);
    await withSession(api.post(`/api/v1/courses/${COURSE_A}/enroll`), student).send({});
    await prisma.courseItem.create({ data: { courseId: COURSE_A, title: "unpublished", sortOrder: 5, isPublished: false } });
    const hidden = await prisma.courseItem.findFirstOrThrow({ where: { title: "unpublished" } });
    expect((await withSession(api.put(`/api/v1/me/items/${hidden.id}/progress`), student).send({ positionSec: 10 })).status).toBe(404);
    expect((await withSession(api.put(`/api/v1/me/items/${items[0]!.id}/progress`), student).send({ positionSec: -5 })).status).toBe(400);
    await prisma.enrollment.updateMany({ data: { status: "CANCELLED" } });
    expect((await withSession(api.put(`/api/v1/me/items/${items[0]!.id}/progress`), student).send({ positionSec: 10 })).status).toBe(403);
    expect(await prisma.courseItemProgress.count()).toBe(0);
  });
});

describe("reviews", () => {
  async function enrolledStudent(phone: string): Promise<Jar> {
    const jar = await signInStudent(app, api, phone);
    await withSession(api.post(`/api/v1/courses/${COURSE_A}/enroll`), jar).send({});
    return jar;
  }

  it("only enrolled students review; (re)submission is always pending until moderated", async () => {
    const student = await signInStudent(app, api, "09120000001");
    expect((await withSession(api.post(`/api/v1/courses/${COURSE_A}/reviews`), student).send({ rating: 5, comment: "عالی بود" })).status).toBe(403);
    await withSession(api.post(`/api/v1/courses/${COURSE_A}/enroll`), student).send({});

    const created = await withSession(api.post(`/api/v1/courses/${COURSE_A}/reviews`), student).send({ rating: 4, comment: "دورهٔ خیلی خوبی بود" });
    expectStatus(created, 200);
    expect(created.body.data).toMatchObject({ courseId: COURSE_A, rating: 4, status: "PENDING" });
    expect((await api.get(`/api/v1/courses/${COURSE_A}`)).body.data).toMatchObject({ ratingAvg: 0, ratingCount: 0 }); // invisible until approved
    expect((await api.get(`/api/v1/courses/${COURSE_A}/reviews`)).body.data).toEqual([]);

    const edited = await withSession(api.post(`/api/v1/courses/${COURSE_A}/reviews`), student).send({ rating: 3, comment: "ولی کاش طولانی‌تر بود" });
    expect(edited.body.data.id).toBe(created.body.data.id);
    expect(await prisma.review.count()).toBe(1);

    const admin = await createStaff(app, api, "mod@example.com", "ADMIN");
    const approve = await withSession(api.patch(`/api/v1/admin/reviews/${created.body.data.id}`), admin).send({ status: "APPROVED" });
    expectStatus(approve, 200);
    expect(approve.body.data.status).toBe("APPROVED");
    expect((await api.get(`/api/v1/courses/${COURSE_A}`)).body.data).toMatchObject({ ratingAvg: 3, ratingCount: 1 });
    expect((await api.get(`/api/v1/courses/${COURSE_A}/reviews`)).body.data[0].comment).toBe("ولی کاش طولانی‌تر بود");

    const resubmitted = await withSession(api.post(`/api/v1/courses/${COURSE_A}/reviews`), student).send({ rating: 5, comment: "بعد از جشن‌های تکمیلی عالی شد" });
    expect(resubmitted.body.data.status).toBe("PENDING"); // an edit goes back to moderation
    expect((await api.get(`/api/v1/courses/${COURSE_A}`)).body.data.ratingCount).toBe(0);

    expect((await withSession(api.patch(`/api/v1/admin/reviews/${created.body.data.id}`), admin).send({ status: "REJECTED" })).status).toBe(400); // reason required
    expectStatus(await withSession(api.patch(`/api/v1/admin/reviews/${created.body.data.id}`), admin).send({ status: "REJECTED", reason: "نامرتبط" }), 200);
    const mine = await api.get("/api/v1/me/reviews").set("Cookie", cookieHeader(student));
    expect(mine.body.data[0]).toMatchObject({ status: "REJECTED", rejectReason: "نامرتبط", courseTitle: expect.any(String) });
    expectStatus(await withSession(api.delete(`/api/v1/me/reviews/${COURSE_A}`), student).send(), 200);
    expect(await prisma.review.count()).toBe(0);

    expect((await withSession(api.post(`/api/v1/courses/${COURSE_A}/reviews`), student).send({ rating: 6, comment: "خیلی خوب" })).status).toBe(400);
    expect((await withSession(api.post(`/api/v1/courses/${COURSE_A}/reviews`), student).send({ rating: 5, comment: "کوت" })).status).toBe(400);
  });

  it("reviews need a live enrolment and a visible course; staff links must be http(s); hidden courses have no public reviews", async () => {
    const student = await signInStudent(app, api, "09120000004");
    const editor = await createStaff(app, api, "ed@example.com", "EDITOR");
    // a cancelled enrolment is not a licence to review
    await withSession(api.post(`/api/v1/courses/${COURSE_B}/enroll`), student).send({});
    expectStatus(await withSession(api.delete(`/api/v1/me/enrollments/${COURSE_B}`), student).send(), 200);
    expect(
      (await withSession(api.post(`/api/v1/courses/${COURSE_B}/reviews`), student).send({ rating: 5, comment: "دورهٔ خوبی بود" })).status,
    ).toBe(403);

    // an archived course is invisible: its review form and its public reviews are 404
    await withSession(api.post(`/api/v1/courses/${COURSE_A}/enroll`), student).send({});
    await withSession(api.post(`/api/v1/courses/${COURSE_A}/reviews`), student).send({ rating: 4, comment: "دورهٔ خوبی بود" });
    const admin = await createStaff(app, api, "mod@example.com", "ADMIN");
    await withSession(api.patch(`/api/v1/admin/reviews/${(await prisma.review.findFirstOrThrow({ where: { courseId: COURSE_A } })).id}`), admin).send({ status: "APPROVED" });
    expect((await api.get(`/api/v1/courses/${COURSE_A}/reviews`)).status).toBe(200);
    await prisma.course.update({ where: { id: COURSE_A }, data: { status: "ARCHIVED" } });
    expect((await api.get(`/api/v1/courses/${COURSE_A}/reviews`)).status).toBe(404);
    expect(
      (await withSession(api.post(`/api/v1/courses/${COURSE_A}/reviews`), student).send({ rating: 4, comment: "دورهٔ خوبی بود" })).status,
    ).toBe(404);
    await prisma.course.update({ where: { id: COURSE_A }, data: { status: "PUBLISHED" } });

    // a link that staff store must be an absolute http(s) URL — never something a learner's browser would execute
    expect(
      (await withSession(api.post(`/api/v1/content/courses`), editor).send({ id: "linked-course", title: "دورهٔ لینک‌دار", majorId: "elec", catId: "auto", link: "javascript:fetch('/api/v1/admin/users')" })).status,
    ).toBe(400);
    for (const link of ["javascript:alert(1)", "data:text/html,x", "//evil.example", "https://evil.example/ok"]) {
      const res = await withSession(api.post(`/api/v1/content/courses`), editor).send({ id: "linked-course", title: "دورهٔ لینک‌دار", majorId: "elec", catId: "auto", link });
      expect(res.status).toBe(link.startsWith("https://") ? 200 : 400);
    }
        const putItems = (body: Record<string, unknown>) =>
      withSession(api.put(`/api/v1/content/courses/linked-course/items`), editor).send(body);
    expect((await putItems({ items: [{ title: "جلسهٔ بیرونی", kind: "SESSION", externalUrl: "javascript:alert(1)" }] })).status).toBe(400);
    expect((await putItems({ items: [{ title: "جلسهٔ بیرونی", kind: "SESSION", externalUrl: "data:text/html,x" }] })).status).toBe(400);
    expectStatus(
      await putItems({ items: [{ title: "جلسهٔ بیرونی", kind: "SESSION", externalUrl: "https://example.com/lesson" }] }),
      200,
    );
    await prisma.course.update({ where: { id: "linked-course" }, data: { link: "javascript:fetch('/x')" } }); // legacy data is neutralised by the web (safeUrl)
    expect((await api.get("/api/v1/courses/linked-course")).status).toBe(404); // draft: invisible to the public
    // the review decision above queued an e-mail in the background: let it finish before the next test
    await app.get(NotificationsService).idle();
  });

  it("moderation and listing are restricted to reviews.moderate", async () => {
    const student = await enrolledStudent("09120000001");
    await withSession(api.post(`/api/v1/courses/${COURSE_A}/reviews`), student).send({ rating: 5, comment: "نظر دانش‌آموز" });
    expect((await withSession(api.get("/api/v1/admin/reviews"), student).send()).status).toBe(403);
    const admin = await createStaff(app, api, "mod2@example.com", "ADMIN");
    const list = await api.get("/api/v1/admin/reviews?status=PENDING").set("Cookie", cookieHeader(admin));
    expect(list.body.data).toHaveLength(1);
    expect(list.body.meta.total).toBe(1);
  });

  it("the database refuses out-of-range ratings regardless of the API", async () => {
    await enrolledStudent("09120000001");
    const userId = (await prisma.user.findFirstOrThrow()).id;
    await expect(prisma.$executeRaw`INSERT INTO "reviews" (id, "userId", "courseId", rating, comment, status, "updatedAt") VALUES ('r1', ${userId}, ${COURSE_A}, 6, 'x', 'PENDING', now())`).rejects.toThrow(/rating_range/);
    await expect(prisma.$executeRaw`INSERT INTO "enrollments" (id, "userId", "courseId", status, source, "progressPct") VALUES ('e1', ${userId}, ${COURSE_A}, 'ACTIVE', 'MANUAL', 101)`).rejects.toThrow(/progress_range/);
  });
});

describe("staff content management", () => {
  it("is limited to content.manage and keeps drafts out of the public catalog until published", async () => {
    const student = await signInStudent(app, api, "09120000001");
    expect((await withSession(api.get("/api/v1/content/courses"), student).send()).status).toBe(403);
    const editor = await createStaff(app, api, "ed@example.com", "EDITOR");
    const list = await api.get("/api/v1/content/courses?status=PUBLISHED").set("Cookie", cookieHeader(editor));
    expect(list.body.meta.total).toBe(2);

    const draft = await withSession(api.post("/api/v1/content/courses"), editor).send({
      id: "engine-cooling-basics",
      majorId: "mech",
      catId: "prop",
      title: "مبانی خنک‌کاری موتور",
      hours: 12,
      intro: "دورهٔ آزمایشی",
      status: "DRAFT",
      sortOrder: 40,
    });
    expectStatus(draft, 200);
    expect(draft.body.data).toMatchObject({ status: "DRAFT", catId: "prop", price: 0, outcomes: [] });
    expect((await api.get("/api/v1/courses/engine-cooling-basics")).status).toBe(404);
    expect((await api.get("/api/v1/catalog")).body.data.courses).toHaveLength(2);
    const staffView = await api.get("/api/v1/courses/engine-cooling-basics").set("Cookie", cookieHeader(editor));
    expectStatus(staffView, 200);

    // the admin form sends every field, including the relation's foreign key and the id
    const publish = await withSession(api.patch("/api/v1/content/courses/engine-cooling-basics"), editor).send({ id: "engine-cooling-basics", majorId: "mech", catId: "prop", status: "PUBLISHED", outcomes: ["سیستم خنک‌کاری"], price: 120_000 });
    expectStatus(publish, 200);
    expect(publish.body.data).toMatchObject({ status: "PUBLISHED", outcomes: ["سیستم خنک‌کاری"], price: 120_000 });
    expect(publish.body.data.publishedAt).toEqual(expect.any(String));
    // a PATCH without sortOrder must not reset the stored order
    expect((await prisma.course.findUniqueOrThrow({ where: { id: "engine-cooling-basics" } })).sortOrder).toBe(40);
    const catalog = (await api.get("/api/v1/catalog")).body.data;
    expect(catalog.courses.map((c: { id: string }) => c.id)).toContain("engine-cooling-basics");
    expect(catalog.majors.find((m: { id: string }) => m.id === "mech").cats.find((c: { slug: string }) => c.slug === "prop").courseCount).toBe(1);
    expect((await withSession(api.post("/api/v1/content/courses"), editor).send({ id: "bad", majorId: "mech", catId: "nope", title: "x yz" })).status).toBe(404);
    expect((await withSession(api.post("/api/v1/content/courses"), editor).send({ id: "Bad Slug", majorId: "mech", catId: "prop", title: "x yz" })).status).toBe(400);
  });

  it("replaces the item list atomically (keep/update/delete) and never deletes courses with enrolments", async () => {
    const editor = await createStaff(app, api, "ed2@example.com", "EDITOR");
    const first = await withSession(api.put(`/api/v1/content/courses/${COURSE_A}/items`), editor).send({ items: [{ title: "جلسهٔ یک", durationSec: 600, isPublished: true }, { title: "جلسهٔ دو", durationSec: 700 }] });
    expectStatus(first, 200);
    expect(first.body.data.map((i: { sortOrder: number }) => i.sortOrder)).toEqual([0, 1]);
    const ids = first.body.data.map((i: { id: string }) => i.id);
    // swap the order, rename, drop the second, add a third → no unique(sortOrder) clash
    const second = await withSession(api.put(`/api/v1/content/courses/${COURSE_A}/items`), editor).send({ items: [{ id: ids[1], title: "جلسهٔ دو (ویرایش)", durationSec: 900, isPublished: true }, { id: ids[0], title: "جلسهٔ یک" }, { title: "جلسهٔ سه" }] });
    expectStatus(second, 200);
    expect(second.body.data.map((i: { title: string; sortOrder: number }) => [i.title, i.sortOrder])).toEqual([["جلسهٔ دو (ویرایش)", 0], ["جلسهٔ یک", 1], ["جلسهٔ سه", 2]]);
    expect(await prisma.courseItem.count({ where: { courseId: COURSE_A } })).toBe(3);
    expect((await withSession(api.put(`/api/v1/content/courses/${COURSE_A}/items`), editor).send({ items: [{ id: "not-an-item", title: "xy" }] })).status).toBe(404);
    expect(await prisma.courseItem.count({ where: { courseId: COURSE_A } })).toBe(3); // nothing changed on failure

    const student = await signInStudent(app, api, "09120000001");
    await withSession(api.post(`/api/v1/courses/${COURSE_A}/enroll`), student).send({});
    const del = await withSession(api.delete(`/api/v1/content/courses/${COURSE_A}`), editor).send();
    expect(del.status).toBe(409);
    expect((await withSession(api.delete("/api/v1/content/categories/mech.auto"), editor).send()).status).toBe(409); // car-powertrain lives here
    expectStatus(await withSession(api.delete("/api/v1/content/courses/car-powertrain-system"), editor).send(), 200);
    expectStatus(await withSession(api.delete("/api/v1/content/categories/mech.misc"), editor).send(), 200);
    expectStatus(await withSession(api.delete("/api/v1/content/majors/chem"), editor).send(), 200); // empty major → deleted (categories cascade)
  });

  it("majors and categories: create, update (immutable id/parent), delete when empty", async () => {
    const admin = await createStaff(app, api, "c@example.com", "ADMIN");
    expectStatus(await withSession(api.post("/api/v1/content/majors"), admin).send({ id: "env", title: "مهندسی محیط‌زیست", sortOrder: 90 }), 200);
    expect((await withSession(api.post("/api/v1/content/majors"), admin).send({ id: "env", title: "تکراری" })).status).toBe(409);
    expectStatus(await withSession(api.post("/api/v1/content/categories"), admin).send({ majorId: "env", slug: "water", title: "منابع آب" }), 200);
    expect((await withSession(api.post("/api/v1/content/categories"), admin).send({ majorId: "env", slug: "water", title: "تکراری" })).status).toBe(409);
    expect((await withSession(api.post("/api/v1/content/categories"), admin).send({ majorId: "nope", slug: "xy", title: "yz" })).status).toBe(404);
    const updated = await withSession(api.patch("/api/v1/content/majors/env"), admin).send({ id: "env", desc: "توضیح", en: "Environmental", isActive: false });
    expect(updated.body.data).toMatchObject({ desc: "توضیح", en: "Environmental", isActive: false });
    expect((await prisma.major.findUniqueOrThrow({ where: { id: "env" } })).sortOrder).toBe(90);
    expect((await api.get("/api/v1/catalog")).body.data.majors.find((m: { id: string }) => m.id === "env")).toBeUndefined(); // inactive major hidden
    const cat = await withSession(api.patch("/api/v1/content/categories/env.water"), admin).send({ majorId: "comp", title: "منابع آب و محیط" });
    expect(cat.status).toBe(200);
    expect((await prisma.category.findUniqueOrThrow({ where: { id: "env.water" } })).majorId).toBe("env"); // parent immutable
    expectStatus(await withSession(api.delete("/api/v1/content/majors/env"), admin).send(), 200);
    expect(await prisma.category.count({ where: { majorId: "env" } })).toBe(0);
  });

  it("admin enrolment management", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const userId = (await prisma.user.findFirstOrThrow()).id;
    const admin = await createStaff(app, api, "e@example.com", "ADMIN");
    expect((await withSession(api.get("/api/v1/admin/enrollments"), student).send()).status).toBe(403);
    expectStatus(await withSession(api.post("/api/v1/admin/enrollments"), admin).send({ userId, courseId: COURSE_B }), 200);
    const list = await api.get(`/api/v1/admin/enrollments?userId=${userId}`).set("Cookie", cookieHeader(admin));
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ user: { id: userId }, courseTitle: "آشنایی با کلیات سیستم پیشران خودرو", status: "ACTIVE", source: "MANUAL" });
    const setStatus = (await withSession(api.patch(`/api/v1/admin/enrollments/${list.body.data[0].id}`), admin).send({ status: "COMPLETED" })) as unknown as request.Response;
    expect(setStatus.body.data.status).toBe("COMPLETED");
    expect((await api.get(`/api/v1/admin/enrollments?userId=${userId}`).set("Cookie", cookieHeader(admin))).body.data[0]).toMatchObject({ courseId: COURSE_B, status: "COMPLETED" });
    expect((await withSession(api.post("/api/v1/admin/enrollments"), admin).send({ userId: "missing", courseId: COURSE_B })).status).toBe(404);
  });

  it("a staff cancellation survives every automatic delivery path — only a NEW payment re-opens access", async () => {
    const student = await signInStudent(app, api, "09120000004");
    const userId = (await api.get("/api/v1/auth/me").set("Cookie", cookieHeader(student))).body.data.user.id as string;
    const admin = await createStaff(app, api, "staff-cancel@example.com", "ADMIN");

    // a paid order (PAID, paid a minute ago) whose enrolment a staff member cancelled on purpose
    const order = await prisma.order.create({
      data: {
        userId,
        totalToman: 100_000,
        items: [{ courseId: COURSE_B, title: "دورهٔ آزمایشی", priceToman: 100_000 }],
        status: "PAID",
        paidWith: "WALLET",
        paidAt: new Date(Date.now() - 60_000),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    const enrollment = await prisma.enrollment.create({
      data: { userId, courseId: COURSE_B, source: "PAYMENT", status: "ACTIVE" },
    });
    expectStatus(await withSession(api.patch(`/api/v1/admin/enrollments/${enrollment.id}`), admin).send({ status: "CANCELLED" }), 200);
    expect((await prisma.enrollment.findUniqueOrThrow({ where: { id: enrollment.id } })).cancelledBy).toBe("STAFF");

    // (1) the read-repair path: the learner opens the paid order — the enrolment stays cancelled
    expectStatus(await withSession(api.get(`/api/v1/me/orders/${order.id}`), student), 200);
    expect((await prisma.enrollment.findUniqueOrThrow({ where: { id: enrollment.id } })).status).toBe("CANCELLED");

    // (2) the reconciliation path (deliverPending walks every recent PAID order) — still cancelled
    await app.get(OrdersService).deliverPending();
    expect((await prisma.enrollment.findUniqueOrThrow({ where: { id: enrollment.id } })).status).toBe("CANCELLED");

    // (3) a re-purchase paid AFTER the cancellation re-opens access (new money, audited)
    const repurchase = await prisma.order.create({
      data: {
        userId,
        totalToman: 100_000,
        items: [{ courseId: COURSE_B, title: "دورهٔ آزمایشی", priceToman: 100_000 }],
        status: "PAID",
        paidWith: "WALLET",
        paidAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    expectStatus(await withSession(api.get(`/api/v1/me/orders/${repurchase.id}`), student), 200);
    expect((await prisma.enrollment.findUniqueOrThrow({ where: { id: enrollment.id } })).status).toBe("ACTIVE");
    expect((await prisma.enrollment.findUniqueOrThrow({ where: { id: enrollment.id } })).cancelledBy).toBeNull();
    // the deliberate re-activation is audited (the silent undo of a cancellation never was)
    await app.get(AuditService).flush();
    expect(
      await prisma.auditLog.count({
        where: { action: "learning.enrollment_reactivated", entityId: enrollment.id },
      }),
    ).toBeGreaterThanOrEqual(1);
  });
});


