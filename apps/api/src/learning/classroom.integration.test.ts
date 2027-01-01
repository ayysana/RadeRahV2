/**
 * Roomit integration over the real HTTP pipeline (PostgreSQL + Redis): the classroom link of a
 * course is private — never in a public response — and reaches a learner only through the
 * enrolment-gated classroom endpoint. Includes the optional host allow-list (ROOMIT_ALLOWED_HOSTS).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import request from "supertest";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { ApiErrorCode } from "@raderah/shared";
import { createTestApp, resetDb } from "../../test/app.helper.js";
import { anonymous, createStaff, expectStatus, signInStudent, withSession } from "../../test/http.helpers.js";
import { seedReferenceContent } from "../../prisma/seed/content.js";
import { AppConfigService } from "../config/index.js";
import { PrismaService } from "../prisma/index.js";
import { RateLimitService } from "../ratelimit/index.js";

let app: NestExpressApplication;
let api: ReturnType<typeof request>;
let prisma: PrismaService;
let rl: RateLimitService;
let env: Record<string, unknown>;

const COURSE_A = "car-electrical-system"; // elec.auto
const COURSE_B = "car-powertrain-system"; // mech.auto
const LINK = "https://roomit.example/j/class-abc";
const ROOM = "/api/v1/courses";
const courseDto = (res: request.Response) => res.body.data as { link: string; hasLink: boolean };

beforeAll(async () => {
  app = await createTestApp();
  prisma = app.get(PrismaService);
  rl = app.get(RateLimitService);
  api = request(app.getHttpServer());
  env = app.get(AppConfigService).env as unknown as Record<string, unknown>;
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetDb(prisma);
  await rl.clear();
  await seedReferenceContent(prisma);
  env.ROOMIT_ALLOWED_HOSTS = "";
});

describe("the Roomit link never travels in a public response", () => {
  it("public catalog and anonymous course page carry hasLink only", async () => {
    await prisma.course.update({ where: { id: COURSE_A }, data: { link: LINK } });
    const catalog = await api.get("/api/v1/catalog");
    expectStatus(catalog, 200);
    const c = catalog.body.data.courses.find((x: { id: string }) => x.id === COURSE_A);
    expect(c).toMatchObject({ link: "", hasLink: true });
    expect(catalog.body.data.courses.find((x: { id: string }) => x.id === COURSE_B)).toMatchObject({ link: "", hasLink: false });
    expect(JSON.stringify(catalog.body)).not.toContain("roomit.example");

    const page = await api.get(`${ROOM}/${COURSE_A}`);
    expectStatus(page, 200);
    expect(courseDto(page)).toMatchObject({ link: "", hasLink: true });
    expect(JSON.stringify(page.body)).not.toContain("roomit.example");

    // search is public too
    const search = await api.get("/api/v1/search?q=برقی");
    expect(JSON.stringify(search.body)).not.toContain("roomit.example");
  });

  it("a signed-in learner without an enrolment — or with a cancelled one — does not see it either", async () => {
    await prisma.course.update({ where: { id: COURSE_A }, data: { link: LINK } });
    const student = await signInStudent(app, api, "09120000001");
    expect(courseDto(await withSession(api.get(`${ROOM}/${COURSE_A}`), student)).link).toBe("");
    expectStatus(await withSession(api.post(`${ROOM}/${COURSE_A}/enroll`), student).send({}), 200);
    expectStatus(await withSession(api.delete(`/api/v1/me/enrollments/${COURSE_A}`), student), 200);
    expect(courseDto(await withSession(api.get(`${ROOM}/${COURSE_A}`), student)).link).toBe("");
    const list = await withSession(api.get("/api/v1/me/enrollments"), student);
    expect(list.body.data[0].course).toMatchObject({ link: "", hasLink: true });
    expect(JSON.stringify(list.body)).not.toContain("roomit.example");
  });

  it("the staff list carries the link (the editor must be able to change it); students never load it", async () => {
    await prisma.course.update({ where: { id: COURSE_A }, data: { link: LINK } });
    const editor = await createStaff(app, api, "ed-roomit@example.com", "EDITOR");
    const res = await withSession(api.get("/api/v1/content/courses"), editor);
    expectStatus(res, 200);
    expect(res.body.data.find((c: { id: string }) => c.id === COURSE_A)).toMatchObject({ link: LINK, hasLink: true });
    const detail = await withSession(api.get(`${ROOM}/${COURSE_A}`), editor);
    expect(courseDto(detail).link).toBe(LINK); // staff read drafts too — they are the link's editors
  });
});

describe("GET /courses/:id/classroom", () => {
  it("anonymous → 401; staff → 403 (student sessions only); unknown course → 404", async () => {
    expectStatus(await anonymous(api.get(`${ROOM}/${COURSE_A}/classroom`)), 401);
    const editor = await createStaff(app, api, "ed2-roomit@example.com", "EDITOR");
    expect((await withSession(api.get(`${ROOM}/${COURSE_A}/classroom`), editor)).status).toBe(403);
    const student = await signInStudent(app, api, "09120000001");
    expectStatus(await withSession(api.get(`${ROOM}/no-such-course/classroom`), student), 404);
  });

  it("needs an active enrolment; without a stored link the url is null («به‌زودی»)", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const denied = await withSession(api.get(`${ROOM}/${COURSE_B}/classroom`), student);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe(ApiErrorCode.FORBIDDEN);
    expectStatus(await withSession(api.post(`${ROOM}/${COURSE_B}/enroll`), student).send({}), 200);
    const res = await withSession(api.get(`${ROOM}/${COURSE_B}/classroom`), student);
    expectStatus(res, 200);
    expect(res.body.data).toEqual({ courseId: COURSE_B, platform: "Roomit (رومیت)", url: null });
  });

  it("an enrolled learner receives the link; the course page and /me/enrollments agree; cancelling closes it", async () => {
    await prisma.course.update({ where: { id: COURSE_A }, data: { link: LINK } });
    const student = await signInStudent(app, api, "09120000001");
    expectStatus(await withSession(api.post(`${ROOM}/${COURSE_A}/enroll`), student).send({}), 200);
    const res = await withSession(api.get(`${ROOM}/${COURSE_A}/classroom`), student);
    expectStatus(res, 200);
    expect(res.body.data).toEqual({ courseId: COURSE_A, platform: "Roomit (رومیت)", url: LINK });
    expect(courseDto(await withSession(api.get(`${ROOM}/${COURSE_A}`), student)).link).toBe(LINK);
    const mine = await withSession(api.get("/api/v1/me/enrollments"), student);
    expect(mine.body.data[0].course.link).toBe(LINK);

    expectStatus(await withSession(api.delete(`/api/v1/me/enrollments/${COURSE_A}`), student), 200);
    expect((await withSession(api.get(`${ROOM}/${COURSE_A}/classroom`), student)).status).toBe(403);
    expect(courseDto(await withSession(api.get(`${ROOM}/${COURSE_A}`), student)).link).toBe("");
  });

  it("ROOMIT_ALLOWED_HOSTS: foreign links are refused when staff save them and never handed out on read", async () => {
    env.ROOMIT_ALLOWED_HOSTS = "roomit.example, conference.example";
    const editor = await createStaff(app, api, "ed3-roomit@example.com", "EDITOR");
    const save = (link: string) => withSession(api.patch(`/api/v1/content/courses/${COURSE_A}`), editor).send({ link });
    const bad = await save("https://evil.example/meeting");
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe(ApiErrorCode.VALIDATION_FAILED);
    expect((await prisma.course.findUniqueOrThrow({ where: { id: COURSE_A } })).link).toBe(""); // unchanged
    for (const ok of [LINK, "https://conference.example/r/1", "https://app.roomit.example/r/2"]) expectStatus(await save(ok), 200);

    // legacy or hand-edited data is not trusted on read either
    await prisma.course.update({ where: { id: COURSE_B }, data: { link: "https://evil.example/x" } });
    const student = await signInStudent(app, api, "09120000001");
    expectStatus(await withSession(api.post(`${ROOM}/${COURSE_B}/enroll`), student).send({}), 200);
    expect((await withSession(api.get(`${ROOM}/${COURSE_B}/classroom`), student)).body.data.url).toBeNull();
    expect(courseDto(await withSession(api.get(`${ROOM}/${COURSE_B}`), student)).link).toBe("");
    // ...and a stored link on an allowed host still reaches the learner
    await prisma.course.update({ where: { id: COURSE_A }, data: { link: LINK } });
    expectStatus(await withSession(api.post(`${ROOM}/${COURSE_A}/enroll`), student).send({}), 200);
    expect((await withSession(api.get(`${ROOM}/${COURSE_A}/classroom`), student)).body.data.url).toBe(LINK);
  });

  it("an archived course has no classroom, even for an enrolled learner", async () => {
    const student = await signInStudent(app, api, "09120000001");
    expectStatus(await withSession(api.post(`${ROOM}/${COURSE_A}/enroll`), student).send({}), 200);
    await prisma.course.update({ where: { id: COURSE_A }, data: { status: "ARCHIVED" } });
    expectStatus(await withSession(api.get(`${ROOM}/${COURSE_A}/classroom`), student), 404);
  });
});

describe("automotive topics (DB-managed «دوره‌های تخصصی خودرو»)", () => {
  it("public list: the nine reference topics, active ones only, no course linked yet", async () => {
    const res = await api.get("/api/v1/auto-topics");
    expectStatus(res, 200);
    expect(res.body.data).toHaveLength(9);
    expect(res.body.data.map((t: { id: string }) => t.id)).toEqual([
      "design", "ice", "hybrid-eng", "ev", "trans", "susp", "autoelec", "parts", "manufact",
    ]);
    expect(res.body.data[0]).toMatchObject({ title: "طراحی خودرو", isActive: true, courseId: null, course: null });
    await prisma.autoTopic.update({ where: { id: "design" }, data: { isActive: false } });
    expect((await api.get("/api/v1/auto-topics")).body.data).toHaveLength(8);
  });

  it("a linked course appears only while it is live; unlinking returns the topic to «به‌زودی»", async () => {
    await prisma.autoTopic.update({ where: { id: "autoelec" }, data: { courseId: COURSE_A } });
    const res = await api.get("/api/v1/auto-topics");
    expect(res.body.data.find((t: { id: string }) => t.id === "autoelec").course).toMatchObject({
      id: COURSE_A, title: "آشنایی با کلیات سیستم برقی خودرو", majorId: "elec", catId: "auto",
    });
    await prisma.course.update({ where: { id: COURSE_A }, data: { status: "DRAFT" } });
    expect((await api.get("/api/v1/auto-topics")).body.data.find((t: { id: string }) => t.id === "autoelec").course).toBeNull();
    await prisma.course.update({ where: { id: COURSE_A }, data: { status: "PUBLISHED" } });
    expect((await api.get("/api/v1/auto-topics")).body.data.find((t: { id: string }) => t.id === "autoelec").course.title).toBeDefined();
  });

  it("staff create / update / delete with validation, permissions and audit; students are refused", async () => {
    const student = await signInStudent(app, api, "09120000001");
    expect((await withSession(api.get("/api/v1/content/auto-topics"), student)).status).toBe(403);
    const editor = await createStaff(app, api, "ed-auto@example.com", "EDITOR");
    const admin = await createStaff(app, api, "ad-auto@example.com", "ADMIN");
    const base = `/api/v1/content/auto-topics`;

    const created = await withSession(api.post(base), editor).send({ id: "cooling", title: "سیستم خنک‌کاری", desc: "رادیاتور، پمپ و مدار خنک‌کاری موتور.", sortOrder: 90 });
    expectStatus(created, 200);
    expect(created.body.data).toMatchObject({ id: "cooling", title: "سیستم خنک‌کاری", sortOrder: 90, isActive: true, courseId: null });

    const dup = await withSession(api.post(base), editor).send({ id: "cooling", title: "تکراری" });
    expect(dup.status).toBe(409);
    const unknownCourse = await withSession(api.post(base), editor).send({ id: "x-topic", title: "موضوع", courseId: "no-such-course" });
    expectStatus(unknownCourse, 404);
    const badSlug = await withSession(api.post(base), editor).send({ id: "Not A Slug", title: "عنوان" });
    expect(badSlug.status).toBe(400);

    const linked = await withSession(api.patch(`${base}/cooling`), editor).send({ courseId: COURSE_B, isActive: false });
    expectStatus(linked, 200);
    expect(linked.body.data).toMatchObject({ courseId: COURSE_B, isActive: false });
    expect((await api.get("/api/v1/auto-topics")).body.data.find((t: { id: string }) => t.id === "cooling")).toBeUndefined();
    const staffList = await withSession(api.get(base), admin);
    expect(staffList.body.data.find((t: { id: string }) => t.id === "cooling").course).toMatchObject({ id: COURSE_B });

    const unlinked = await withSession(api.patch(`${base}/cooling`), admin).send({ courseId: null });
    expectStatus(unlinked, 200);
    expect(unlinked.body.data.courseId).toBeNull();

    const audit = await prisma.auditLog.findMany({ where: { entityType: "auto_topic", entityId: "cooling" }, orderBy: { createdAt: "asc" } });
    expect(audit.map((a) => a.action)).toEqual(["content.auto_topic_created", "content.auto_topic_updated", "content.auto_topic_updated"]);
    expect((audit[0]!.metadata as { courseId: unknown }).courseId).toBeNull();

    expectStatus(await withSession(api.delete(`${base}/cooling`), admin), 200);
    expect(await prisma.autoTopic.count()).toBe(9);
    expectStatus(await withSession(api.get(base), admin), 200);
    const forbidden = await withSession(api.delete(`${base}/design`), student);
    expect(forbidden.status).toBe(403);
  });
});
