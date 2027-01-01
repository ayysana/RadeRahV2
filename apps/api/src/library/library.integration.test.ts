/**
 * Phase 4 over the real HTTP pipeline (in-memory storage driver): the learning files library
 * (upload / external link / downloads / restrictions) and the magazine articles CMS.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import request from "supertest";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { ApiErrorCode } from "@raderah/shared";
import { createTestApp, resetDb } from "../../test/app.helper.js";
import { cookieHeader, createStaff, expectStatus, signInStudent, withSession, type Jar } from "../../test/http.helpers.js";
import { seedReferenceContent, seedReferenceFiles } from "../../prisma/seed/content.js";
import { REFERENCE_FILES, readReferenceFile } from "../../prisma/seed/reference-files.js";
import { storageEnvSchema } from "../config/env.js";
import { PrismaService } from "../prisma/index.js";
import { RateLimitService } from "../ratelimit/index.js";
import { StorageService } from "../storage/index.js";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { AppConfigService } from "../config/index.js";

let app: NestExpressApplication;
let api: ReturnType<typeof request>;
let prisma: PrismaService;
let rl: RateLimitService;
let editor: Jar;

const PDF = Buffer.from("%PDF-1.4\n%âãÏÓ\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n", "latin1");
const uploadUrl = (q: Record<string, string>) =>
  "/api/v1/files/upload?" + new URLSearchParams(q).toString();
const ARTICLE = {
  id: "test-article",
  title: "مقالهٔ آزمایشی خنک‌کاری",
  intro: "چکیدهٔ کوتاه مقالهٔ آزمایشی دربارهٔ سیستم خنک‌کاری.",
  body: "## معرفی\n\nاین متن مقالهٔ آزمایشی است و چند کلمه برای عبور از حداقل دارد.\n\n- یک\n- دو",
  category: "آموزش مفاهیم مهندسی",
};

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
  editor = await createStaff(app, api, "ed@example.com", "EDITOR");
});

describe("articles (magazine CMS)", () => {
  it("keeps the four real articles: public list without bodies, detail counts views, drafts invisible", async () => {
    const list = await api.get("/api/v1/articles?pageSize=50");
    expectStatus(list, 200);
    expect(list.body.data.map((a: { id: string }) => a.id)).toEqual([
      "dashboard-lights-on-no-crank",
      "high-rpm-low-acceleration",
      "torque-vs-horsepower",
      "why-cars-use-12-volts",
    ]);
    expect(list.body.data[0]).toMatchObject({ status: "PUBLISHED", body: "", cover: "/articles/dashboard-lights-on-no-crank/starter-1600.webp", widget: "voltdrop" });
    expect(list.body.data[0].readingMinutes).toBeGreaterThan(1);
    expect(list.body.data[0].wordCount).toBeGreaterThan(200);
    expect(list.body.meta.total).toBe(4);
    const byCat = await api.get(`/api/v1/articles?category=${encodeURIComponent("برق خودرو")}`);
    expect(byCat.body.data).toHaveLength(2);

    const first = await api.get("/api/v1/articles/torque-vs-horsepower");
    expectStatus(first, 200);
    expect(first.body.data.viewCount).toBe(1);
    expect(first.body.data.body).toContain("##");
    expect((await api.get("/api/v1/articles/torque-vs-horsepower")).body.data.viewCount).toBe(2);
    expect((await api.get("/api/v1/articles/nope")).status).toBe(404);
    expect((await api.get(`/api/v1/articles?q=${encodeURIComponent("گشتاور")}`)).body.data.length).toBeGreaterThanOrEqual(1);
  });

  it("staff create / publish / update / delete; validation and permissions", async () => {
    const student = await signInStudent(app, api, "09120000001");
    expect((await withSession(api.post("/api/v1/articles"), student).send(ARTICLE)).status).toBe(403);

    const draft = await withSession(api.post("/api/v1/articles"), editor).send(ARTICLE);
    expectStatus(draft, 200);
    expect(draft.body.data).toMatchObject({ id: ARTICLE.id, status: "DRAFT", publishedAt: null, readingMinutes: 1 });
    expect((await api.get("/api/v1/articles")).body.data.map((a: { id: string }) => a.id)).not.toContain(ARTICLE.id);
    expect((await api.get(`/api/v1/articles/${ARTICLE.id}`)).status).toBe(404);
    expect((await withSession(api.get(`/api/v1/articles/${ARTICLE.id}`), editor)).status).toBe(200); // staff reads drafts
    expect((await withSession(api.get("/api/v1/articles"), editor)).body.data.map((a: { id: string }) => a.id)).toContain(ARTICLE.id);
    expect((await withSession(api.post("/api/v1/articles"), editor).send(ARTICLE)).status).toBe(409); // duplicate id

    const publish = await withSession(api.patch(`/api/v1/articles/${ARTICLE.id}`), editor).send({ status: "PUBLISHED", relatedId: "torque-vs-horsepower" });
    expectStatus(publish, 200);
    expect(publish.body.data).toMatchObject({ status: "PUBLISHED", relatedId: "torque-vs-horsepower" });
    expect(publish.body.data.publishedAt).toEqual(expect.any(String));
    expect((await api.get(`/api/v1/articles/${ARTICLE.id}`)).body.data.id).toBe(ARTICLE.id);

    expect((await withSession(api.patch(`/api/v1/articles/${ARTICLE.id}`), editor).send({ relatedId: "missing" })).status).toBe(400);
    expect((await withSession(api.patch(`/api/v1/articles/${ARTICLE.id}`), editor).send({ body: "short" })).status).toBe(400);
    expect((await withSession(api.post("/api/v1/articles"), editor).send({ ...ARTICLE, id: "Bad Slug" })).status).toBe(400);

    // an article that others link to as "related" cannot be deleted while it is referenced
    const linked = await withSession(api.delete("/api/v1/articles/torque-vs-horsepower"), editor).send();
    expectStatus(linked, 409);
    expect(linked.body.error.code).toBe(ApiErrorCode.CONFLICT);
    expect(linked.body.error.message).toMatch(/مقالهٔ مرتبط/);

    expectStatus(await withSession(api.delete(`/api/v1/articles/${ARTICLE.id}`), editor).send(), 200);
    expect((await api.get(`/api/v1/articles/${ARTICLE.id}`)).status).toBe(404);
    expect(await prisma.article.count()).toBe(4); // the real ones stay
  });
});

describe("files library", () => {
  it("uploads through the API (memory driver), streams downloads back and rejects unsupported formats", async () => {
    const upload = await withSession(
      api
        .post(uploadUrl({ fileName: "jozve.pdf", title: "جزوهٔ خنک‌کاری", category: "خنک‌کاری", format: "PDF" }))
        .set("Content-Type", "application/pdf"),
      editor,
    ).send(PDF);
    expectStatus(upload, 200);
    expect(upload.body.data).toMatchObject({ title: "جزوهٔ خنک‌کاری", format: "PDF", mimeType: "application/pdf", visibility: "PUBLIC", external: false });
    expect(upload.body.data.sizeBytes).toBe(PDF.length);

    const list = await api.get("/api/v1/files");
    expectStatus(list, 200);
    expect(list.body.data).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toMatch(/storageKey|sha256|uploads\//); // internals stay internal

    const down = await api.get(`/api/v1/files/${upload.body.data.id}/download`);
    expectStatus(down, 200);
    expect(Buffer.from(down.body).equals(PDF)).toBe(true);
    expect(down.headers["content-type"]).toBe("application/pdf");
    expect(String(down.headers["content-disposition"])).toMatch(/^attachment; filename\*=UTF-8''jozve\.pdf$/);
    expect((await prisma.storedFile.findFirstOrThrow()).downloadCount).toBe(1);

    const bad = await withSession(
      api.post(uploadUrl({ fileName: "tool.exe", title: "ابزار", category: "x", format: "EXE" })).set("Content-Type", "application/octet-stream"),
      editor,
    ).send(Buffer.from("MZ"));
    expect(bad.status).toBe(415);
    expect(bad.body.error.code).toBe(ApiErrorCode.UNSUPPORTED_MEDIA_TYPE);
    expect((await withSession(api.post(uploadUrl({ fileName: "e.pdf", title: "خالی", category: "x", format: "PDF" })), editor).send()).status).toBe(400);
    expect(await prisma.storedFile.count()).toBe(1);
  });

  it("external links, updates, deletion and staff-only management", async () => {
    const student = await signInStudent(app, api, "09120000001");
    const body = { title: "جزوهٔ بیرونی", category: "انتقال قدرت", format: "PDF", externalUrl: "https://example.com/jozve.pdf" };
    expect((await withSession(api.post("/api/v1/files"), student).send(body)).status).toBe(403);
    const created = await withSession(api.post("/api/v1/files"), editor).send(body);
    expectStatus(created, 200);
    expect(created.body.data).toMatchObject({ external: true, visibility: "PUBLIC" });
    expect((await withSession(api.post("/api/v1/files"), editor).send({ ...body, externalUrl: "javascript:alert(1)" })).status).toBe(400);

    // no real redirect target is followed here: the API answers 302 to the external link
    const down = await api.get(`/api/v1/files/${created.body.data.id}/download`);
    expect(down.status).toBe(302);
    expect(down.headers.location).toBe("https://example.com/jozve.pdf");
    // the public DTO never carries the link; staff get it from the detail route (to edit a linked file)
    expect(created.body.data).not.toHaveProperty("externalUrl");
    expect((await api.get(`/api/v1/files/${created.body.data.id}/detail`)).status).toBe(401);
    expect((await api.get(`/api/v1/files/${created.body.data.id}/detail`).set("Cookie", cookieHeader(student))).status).toBe(403);
    const detail = await withSession(api.get(`/api/v1/files/${created.body.data.id}/detail`), editor);
    expectStatus(detail, 200);
    expect(detail.body.data).toMatchObject({ id: created.body.data.id, externalUrl: "https://example.com/jozve.pdf", visibility: "PUBLIC" });
    expect((await api.get("/api/v1/files/no-such-file/detail")).status).toBe(401);

    // the update path keeps the same rule as creation: http(s) only
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "ftp://files.example/x"])
      expect((await withSession(api.patch(`/api/v1/files/${created.body.data.id}`), editor).send({ externalUrl: bad })).status).toBe(400);
    expect((await api.get(`/api/v1/files/${created.body.data.id}/download`).redirects(0)).headers.location).toBe("https://example.com/jozve.pdf");

    // an uploaded file's type/size/format describe its bytes and cannot be rewritten through the edit form
    const uploaded = await withSession(api.post("/api/v1/files/upload?fileName=a.pdf&title=جزوه&category=انتقال قدرت&format=PDF"), editor).send(Buffer.from("%PDF-1.4 test"));
    expectStatus(uploaded, 200);
    const before = await prisma.storedFile.findUniqueOrThrow({ where: { id: uploaded.body.data.id } });
    const edited = await withSession(api.patch(`/api/v1/files/${uploaded.body.data.id}`), editor).send({ title: "جزوهٔ جدید", mimeType: "text/html", sizeBytes: 1, format: "HTML" });
    expectStatus(edited, 200);
    expect(edited.body.data).toMatchObject({ title: "جزوهٔ جدید", format: "PDF", mimeType: before.mimeType, sizeBytes: before.sizeBytes });

    const renamed = await withSession(api.patch(`/api/v1/files/${created.body.data.id}`), editor).send({ title: "جزوهٔ ویرایش‌شده" });
    expect(renamed.body.data.title).toBe("جزوهٔ ویرایش‌شده");
    expectStatus(await withSession(api.delete(`/api/v1/files/${created.body.data.id}`), editor).send(), 200);
    expect((await api.get(`/api/v1/files/${created.body.data.id}/download`).redirects(0)).status).toBe(404);
  });

  it("restricted files download only with an active enrolment in the linked course", async () => {
    const COURSE = "car-powertrain-system";
    const restricted = await withSession(
      api
        .post(uploadUrl({ fileName: "t.pdf", title: "جزوهٔ ویژه", category: "خودرو", format: "PDF", visibility: "RESTRICTED", courseId: COURSE }))
        .set("Content-Type", "application/pdf"),
      editor,
    ).send(PDF);
    expectStatus(restricted, 200);
    expect(restricted.body.data).toMatchObject({ visibility: "RESTRICTED", courseId: COURSE });
    expect(
      (await withSession(
        api.post(uploadUrl({ fileName: "t.pdf", title: "جزوهٔ ویژه", category: "خودرو", format: "PDF", visibility: "RESTRICTED" })),
        editor,
      ).send(PDF)).status,
    ).toBe(400);
    const id = restricted.body.data.id;
    expect((await api.get(`/api/v1/files/${id}/download`).redirects(0)).status).toBe(403); // anonymous
    const other = await signInStudent(app, api, "09120000002");
    expect((await api.get(`/api/v1/files/${id}/download`).set("Cookie", cookieHeader(other)).redirects(0)).status).toBe(403);
    expect((await api.get(`/api/v1/files/${id}/download`).set("Cookie", cookieHeader(editor)).redirects(0)).status).toBe(403); // staff is not a student
    const student = await signInStudent(app, api, "09120000001");
    expectStatus(await withSession(api.post(`/api/v1/courses/${COURSE}/enroll`), student).send({}), 200);
    const okDown = await api.get(`/api/v1/files/${id}/download`).set("Cookie", cookieHeader(student));
    expect(okDown.status).toBe(200);
    expect(Buffer.from(okDown.body).equals(PDF)).toBe(true);
  });

  it("bodies over UPLOAD_MAX_MB are rejected with 413 before anything is stored", async () => {
    const big = Buffer.alloc(26 * 1024 * 1024, 1); // the default limit is 25 MB
    const res = await withSession(
      api.post(uploadUrl({ fileName: "big.pdf", title: "بزرگ", category: "خودرو", format: "PDF" })).set("Content-Type", "application/pdf"),
      editor,
    ).send(big);
    expectStatus(res, 413);
    expect(res.body.error.code).toBe(ApiErrorCode.PAYLOAD_TOO_LARGE);
    expect(res.body.error.message).toBe("حجم ارسال بیشتر از حد مجاز است.");
    expect(await prisma.storedFile.count()).toBe(0);
  }, 60_000);

  it("identical uploads share one stored object, which survives deleting one of the rows", async () => {
    const q = uploadUrl({ fileName: "same.pdf", title: "یکسان یک", category: "خودرو", format: "PDF" });
    const first = await withSession(api.post(q), editor).set("Content-Type", "application/pdf").send(PDF);
    const second = await withSession(api.post(uploadUrl({ fileName: "copy.pdf", title: "یکسان دو", category: "خودرو", format: "PDF" })), editor)
      .set("Content-Type", "application/pdf")
      .send(PDF);
    expectStatus(first, 200);
    expectStatus(second, 200);
    const rows = await prisma.storedFile.findMany({ orderBy: { createdAt: "asc" } });
    expect(rows).toHaveLength(2);
    expect(rows[0]!.storageKey).toBe(rows[1]!.storageKey); // content-addressed
    expect(rows[0]!.sha256).toBe(rows[1]!.sha256);

    expectStatus(await withSession(api.delete(`/api/v1/files/${first.body.data.id}`), editor).send(), 200);
    const survivor = await api.get(`/api/v1/files/${second.body.data.id}/download`);
    expectStatus(survivor, 200);
    expect(Buffer.from(survivor.body).equals(PDF)).toBe(true);

    expectStatus(await withSession(api.delete(`/api/v1/files/${second.body.data.id}`), editor).send(), 200);
    expect((await api.get(`/api/v1/files/${second.body.data.id}/download`).redirects(0)).status).toBe(404);
    expect(await prisma.storedFile.count()).toBe(0);
  });
});

describe("the four real educational packages (reference files)", () => {
  const storageEnv = (overrides: Record<string, unknown>) =>
    ({ env: { ...storageEnvSchema.parse({}), ...overrides } }) as unknown as Pick<AppConfigService, "env">;

  it("the bundled packages match their registered sha256 and sizes", async () => {
    expect(REFERENCE_FILES).toHaveLength(4);
    for (const ref of REFERENCE_FILES) {
      const body = await readReferenceFile(ref); // throws when the bytes on disk differ from the registry
      expect(createHash("sha256").update(body).digest("hex")).toBe(ref.sha256);
      expect(body.length).toBe(ref.sizeBytes);
    }
  });

  it("seed: rows once, bytes in the storage backend, download returns the original bytes; re-running changes nothing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "raderah-files-"));
    const local = new StorageService(storageEnv({ STORAGE_DRIVER: "local", STORAGE_LOCAL_DIR: dir }));
    const apiStorage = app.get(StorageService);
    try {
      expect(await seedReferenceFiles(prisma, local)).toEqual({ files: 4, objectsRestored: 0, skipped: 0 });
      // the API of this test file runs on the in-memory driver: hand it the same objects a shared store would hold
      for (const ref of REFERENCE_FILES) await apiStorage.put(StorageService.keyFor(ref.sha256, "zip"), await readReferenceFile(ref), "application/zip");

      const list = await api.get("/api/v1/files?page=1&pageSize=100");
      expectStatus(list, 200);
      expect(list.body.data).toHaveLength(4);
      expect(list.body.data.map((f: { id: string }) => f.id)).toEqual(expect.arrayContaining(REFERENCE_FILES.map((f) => f.id)));
      expect(list.body.data[0]).toMatchObject({ format: "ZIP", mimeType: "application/zip", category: "خودرو", visibility: "PUBLIC", external: false, courseId: null });
      expect(JSON.stringify(list.body)).not.toMatch(/storageKey|sha256|uploads\//); // internals stay internal

      for (const ref of REFERENCE_FILES) {
        const row = await prisma.storedFile.findUniqueOrThrow({ where: { id: ref.id } });
        expect(row).toMatchObject({ title: ref.title, sizeBytes: ref.sizeBytes, sha256: ref.sha256, fileName: ref.fileName, visibility: "PUBLIC" });
        // the bytes really sit in the local backend
        const onDisk = await readFile(join(dir, row.storageKey!));
        expect(createHash("sha256").update(onDisk).digest("hex")).toBe(ref.sha256);

        // superagent has no binary parser for application/zip → read the raw bytes explicitly
        const down = await api
          .get(`/api/v1/files/${ref.id}/download`)
          .buffer(true)
          .parse((res, done) => {
            const chunks: Buffer[] = [];
            res.on("data", (c: Buffer) => chunks.push(c));
            res.on("end", () => done(null, Buffer.concat(chunks)));
          });
        expectStatus(down, 200);
        expect(createHash("sha256").update(down.body as Buffer).digest("hex")).toBe(ref.sha256); // byte-for-byte the uploaded package
        expect(down.headers["content-type"]).toBe("application/zip");
        expect(String(down.headers["content-disposition"])).toBe(`attachment; filename*=UTF-8''${encodeURIComponent(ref.fileName)}`);
      }
      expect((await prisma.storedFile.findUniqueOrThrow({ where: { id: REFERENCE_FILES[0].id } })).downloadCount).toBe(1);

      // idempotent: nothing is re-created, a staff edit is never overwritten, a lost object is restored
      await prisma.storedFile.update({ where: { id: REFERENCE_FILES[0].id }, data: { title: "عنوان ویرایش‌شده توسط مدیر" } });
      expect(await seedReferenceFiles(prisma, local)).toEqual({ files: 0, objectsRestored: 0, skipped: 0 });
      expect((await prisma.storedFile.findUniqueOrThrow({ where: { id: REFERENCE_FILES[0].id } })).title).toBe("عنوان ویرایش‌شده توسط مدیر");
      await local.delete((await prisma.storedFile.findUniqueOrThrow({ where: { id: REFERENCE_FILES[1].id } })).storageKey!);
      expect(await seedReferenceFiles(prisma, local)).toEqual({ files: 0, objectsRestored: 1, skipped: 0 });
      expect(await local.exists((await prisma.storedFile.findUniqueOrThrow({ where: { id: REFERENCE_FILES[1].id } })).storageKey!)).toBe(true);

      // the category filter of the public page finds them
      expect((await api.get("/api/v1/files?category=خودرو")).body.meta.total).toBe(4);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("the in-memory driver cannot persist them (another process): skipped, no half-working rows", async () => {
    const memory = new StorageService(storageEnv({ STORAGE_DRIVER: "memory" }));
    expect(await seedReferenceFiles(prisma, memory)).toEqual({ files: 0, objectsRestored: 0, skipped: 4 });
    expect(await prisma.storedFile.count()).toBe(0);
  });
});
