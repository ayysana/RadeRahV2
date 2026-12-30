/**
 * Phase 3 over the real HTTP pipeline (mock SpotPlayer provider): licence lifecycle around
 * enrolments, the learner's lessons endpoint, staff licence administration and the /spotx route.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import request from "supertest";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { ApiErrorCode } from "@raderah/shared";
import { createTestApp, resetDb } from "../../test/app.helper.js";
import { cookieHeader, createStaff, expectStatus, signInStudent, withSession, type Jar } from "../../test/http.helpers.js";
import { seedReferenceContent } from "../../prisma/seed/content.js";
import { PrismaService } from "../prisma/index.js";
import { PLACEHOLDER_NAME } from "../users/index.js";
import { RateLimitService } from "../ratelimit/index.js";
import { SpotPlayerService } from "./spotplayer.service.js";

let app: NestExpressApplication;
let api: ReturnType<typeof request>;
let prisma: PrismaService;
let rl: RateLimitService;
let spot: SpotPlayerService;

const COURSE = "car-powertrain-system"; // mech.auto — free and published
const SPOT_COURSE = "5d2ee35bcddc092a304ae5eb";
const lessons = (jar: Jar) => api.get(`/api/v1/me/courses/${COURSE}/lessons`).set("Cookie", cookieHeader(jar));

beforeAll(async () => {
  app = await createTestApp();
  prisma = app.get(PrismaService);
  rl = app.get(RateLimitService);
  spot = app.get(SpotPlayerService);
  api = request(app.getHttpServer());
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetDb(prisma);
  await rl.clear();
  await seedReferenceContent(prisma);
  spot.mock!.calls.length = 0;
  spot.mock!.failNext = false;
});

/** links the course to a SpotPlayer course with two hosted lessons and one file */
async function linkCourse() {
  const editor = await createStaff(app, api, "ed@example.com", "EDITOR");
  expectStatus(
    await withSession(api.patch(`/api/v1/content/courses/${COURSE}`), editor).send({ spotCourseIds: [SPOT_COURSE] }),
    200,
  );
  const items = await withSession(api.put(`/api/v1/content/courses/${COURSE}/items`), editor).send({
    items: [
      { title: "جلسهٔ یک", kind: "VIDEO", durationSec: 600, spotItemId: "5d5aa90f9b2c367378de11f2", isPublished: true },
      { title: "جلسهٔ دو", kind: "VIDEO", durationSec: 900, spotItemId: "5d5aa90f9b2c367378de11f3", isPublished: true },
      { title: "جزوه", kind: "FILE", externalUrl: "https://example.com/jozve.pdf", isPublished: true },
    ],
  });
  expectStatus(items, 200);
  expect(items.body.data.map((i: { spotItemId: string | null }) => i.spotItemId)).toEqual(["5d5aa90f9b2c367378de11f2", "5d5aa90f9b2c367378de11f3", null]);
  // a hosted video id is only valid on VIDEO items
  expect((await withSession(api.put(`/api/v1/content/courses/${COURSE}/items`), editor).send({ items: [{ title: "bad", kind: "FILE", spotItemId: "x" }] })).status).toBe(400);
  return editor;
}

const rowsFor = async (userId: string) =>
  prisma.spotLicence.findMany({ where: { userId, courseId: COURSE } });

describe("licences follow enrolments", () => {
  it("enrolling in a course with hosted video issues a licence and the lessons endpoint reveals its key to its owner only", async () => {
    await linkCourse();
    expect((await api.get(`/api/v1/courses/${COURSE}`)).body.data.spotCourseIds).toEqual([SPOT_COURSE]);

    const student = await signInStudent(app, api, "09120000001");
    const me = (await api.get("/api/v1/auth/me").set("Cookie", cookieHeader(student))).body.data.user.id as string;
    expectStatus(await withSession(api.post(`/api/v1/courses/${COURSE}/enroll`), student).send({}), 200);

    const [row] = await rowsFor(me);
    expect(row).toMatchObject({ status: "ACTIVE", remoteId: expect.stringMatching(/^mock/), issuedAt: expect.any(Date), attempts: 1 });
    const sent = spot.mock!.calls[0]!.input as { courseIds: string[]; watermark: string; devices: unknown };
    expect(sent).toMatchObject({ courseIds: [SPOT_COURSE], name: PLACEHOLDER_NAME, watermark: "+989120000001", devices: { p6: 1 } });
    const key = (await lessons(student)).body.data.licence.key;
    expect(row!.keyEnc).not.toContain(key);
    expect(key).toMatch(/^[a-f0-9]{64}$/);

    const res = await lessons(student);
    expectStatus(res, 200);
    expect(res.body.data).toMatchObject({
      course: { id: COURSE },
      enrollment: { status: "ACTIVE", progressPct: 0 },
      licence: { status: "ACTIVE", key, courseIds: [SPOT_COURSE] },
      items: [
        { title: "جلسهٔ یک", kind: "VIDEO", spotItemId: "5d5aa90f9b2c367378de11f2", completed: false, positionSec: 0, externalUrl: null },
        { title: "جلسهٔ دو", kind: "VIDEO", spotItemId: "5d5aa90f9b2c367378de11f3", completed: false },
        { title: "جزوه", kind: "FILE", spotItemId: null, externalUrl: "https://example.com/jozve.pdf", completed: false },
      ],
    });

    // a course without hosted video has no licence at all
    const plain = await prisma.course.findUniqueOrThrow({ where: { id: "car-electrical-system" } });
    expect(plain.spotCourseIds).toEqual([]);
    expectStatus(await withSession(api.post("/api/v1/courses/car-electrical-system/enroll"), student).send({}), 200);
    expect((await api.get("/api/v1/me/courses/car-electrical-system/lessons").set("Cookie", cookieHeader(student))).body.data.licence).toBeNull();

    // only the enrolled owner sees lessons or a key
    expect((await api.get(`/api/v1/me/courses/${COURSE}/lessons`)).status).toBe(401);
    const other = await signInStudent(app, api, "09120000002");
    expect((await lessons(other)).status).toBe(403);
    const staffReader = await createStaff(app, api, "ed2@example.com", "EDITOR");
    expect((await lessons(staffReader)).status).toBe(403);
    expect((await api.get("/api/v1/me/courses/no-such-course/lessons").set("Cookie", cookieHeader(student))).status).toBe(404);
  });

  it("a SpotPlayer failure never blocks the enrolment; the licence is retried lazily or by staff", async () => {
    const editor = await linkCourse();
    spot.mock!.failNext = true;
    const student = await signInStudent(app, api, "09120000001");
    expectStatus(await withSession(api.post(`/api/v1/courses/${COURSE}/enroll`), student).send({}), 200);
    const me = (await api.get("/api/v1/auth/me").set("Cookie", cookieHeader(student))).body.data.user.id as string;
    let [row] = await rowsFor(me);
    expect(row).toMatchObject({ status: "FAILED", attempts: 1, lastError: "mock failure", keyEnc: null });
    // opening the lessons page retries, but not within the back-off window
    const pending = await lessons(student);
    expectStatus(pending, 200);
    expect(pending.body.data.licence).toMatchObject({ status: "FAILED", key: null });
    expect(spot.mock!.calls).toHaveLength(1);

    // the licence key never appears in the admin list; editors cannot manage licences
    const admin = await createStaff(app, api, "admin@example.com", "ADMIN");
    const list = await withSession(api.get(`/api/v1/admin/spot-licences?courseId=${COURSE}`), admin);
    expectStatus(list, 200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ status: "FAILED", userId: me, userName: PLACEHOLDER_NAME, courseTitle: "آشنایی با کلیات سیستم پیشران خودرو", attempts: 1, lastError: "mock failure" });
    expect(JSON.stringify(list.body)).not.toMatch(/"[a-f0-9]{64}"/);
    expect((await api.get("/api/v1/admin/spot-licences").set("Cookie", cookieHeader(editor))).status).toBe(403);

    const retry = await withSession(api.post(`/api/v1/admin/spot-licences/${row!.id}/retry`), admin).send({});
    expectStatus(retry, 200);
    expect(retry.body.data.status).toBe("ACTIVE");
    [row] = await rowsFor(me);
    expect(row).toMatchObject({ status: "ACTIVE", attempts: 2, lastError: null });
    expect((await lessons(student)).body.data.licence).toMatchObject({ status: "ACTIVE", key: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect((await withSession(api.get(`/api/v1/admin/spot-licences?status=ACTIVE`), admin)).body.meta.total).toBe(1);
  });

  it("cancelling blocks the licence at SpotPlayer, re-activating restores it; remote failures are reported, never hidden", async () => {
    await linkCourse();
    const admin = await createStaff(app, api, "admin@example.com", "ADMIN");
    const student = await signInStudent(app, api, "09120000001");
    await withSession(api.post(`/api/v1/courses/${COURSE}/enroll`), student).send({});
    const me = (await api.get("/api/v1/auth/me").set("Cookie", cookieHeader(student))).body.data.user.id as string;
    const [row] = await rowsFor(me);
    const enrollment = await prisma.enrollment.findFirstOrThrow({ where: { userId: me } });

    spot.mock!.failNext = true; // SpotPlayer did not accept the block → stays ACTIVE with the failure recorded
    const failed = await withSession(api.post(`/api/v1/admin/spot-licences/${row!.id}/revoke`), admin).send({ reason: "test" });
    expectStatus(failed, 200);
    expect(failed.body.data).toMatchObject({ status: "ACTIVE", lastError: "block: mock failure" });
    expect((await rowsFor(me))[0]!.status).toBe("ACTIVE");

    expectStatus(await withSession(api.delete(`/api/v1/me/enrollments/${COURSE}`), student).send(), 200);
    let [after] = await rowsFor(me);
    expect(after).toMatchObject({ status: "REVOKED", revokedAt: expect.any(Date), lastError: null });
    expect(spot.mock!.calls.at(-1)).toEqual({ op: "setDevices", input: { remoteId: row!.remoteId, devices: { p0: 0, p1: 0, p2: 0, p3: 0, p4: 0, p5: 0, p6: 0 } } });
    // a cancelled enrolment closes the lesson page (and with it access to the key)
    const blocked = await lessons(student);
    expect(blocked.status).toBe(403);

    // staff re-activates the enrolment → the licence is restored and works again
    expectStatus(await withSession(api.patch(`/api/v1/admin/enrollments/${enrollment.id}`), admin).send({ status: "ACTIVE" }), 200);
    [after] = await rowsFor(me);
    expect(after).toMatchObject({ status: "ACTIVE", revokedAt: null });
    expect(spot.mock!.calls.at(-1)).toEqual({ op: "setDevices", input: { remoteId: row!.remoteId, devices: { p6: 1 } } });
    expect((await lessons(student)).body.data.licence).toMatchObject({ status: "ACTIVE", key: expect.stringMatching(/^[a-f0-9]{64}$/) });

    const revoked = await withSession(api.post(`/api/v1/admin/spot-licences/${row!.id}/revoke`), admin).send({});
    expect(revoked.body.data).toMatchObject({ status: "REVOKED", lastError: null });
    expect((await lessons(student)).body.data.licence.key).toBeNull(); // the enrolment stays active, the licence does not
    expectStatus(await withSession(api.post(`/api/v1/admin/spot-licences/${row!.id}/restore`), admin).send({}), 200);
    expect((await lessons(student)).body.data.licence.status).toBe("ACTIVE");

    // manual enrolment issues a licence too, and a staff-cancelled enrolment blocks it
    const other = await signInStudent(app, api, "09120000002");
    const otherId = (await api.get("/api/v1/auth/me").set("Cookie", cookieHeader(other))).body.data.user.id as string;
    const manual = await withSession(api.post("/api/v1/admin/enrollments"), admin).send({ userId: otherId, courseId: COURSE });
    expectStatus(manual, 200);
    expect((await rowsFor(otherId))[0]!.status).toBe("ACTIVE");
    expectStatus(await withSession(api.patch(`/api/v1/admin/enrollments/${manual.body.data.id}`), admin).send({ status: "CANCELLED" }), 200);
    expect((await rowsFor(otherId))[0]!.status).toBe("REVOKED");
  });

  it("re-enrolling after a self-cancel brings the licence back; a licence revoked by staff stays revoked", async () => {
    await linkCourse();
    const admin = await createStaff(app, api, "admin@example.com", "ADMIN");
    const student = await signInStudent(app, api, "09120000003");
    const me = (await api.get("/api/v1/auth/me").set("Cookie", cookieHeader(student))).body.data.user.id as string;
    expectStatus(await withSession(api.post(`/api/v1/courses/${COURSE}/enroll`), student).send({}), 200);
    const [row] = await rowsFor(me);
    expect(row!.status).toBe("ACTIVE");

    // the learner cancels → the licence is blocked; the learner comes back → it is restored
    expectStatus(await withSession(api.delete(`/api/v1/me/enrollments/${COURSE}`), student).send(), 200);
    expect((await rowsFor(me))[0]).toMatchObject({ status: "REVOKED", revokeReason: "enrolment" });
    expectStatus(await withSession(api.post(`/api/v1/courses/${COURSE}/enroll`), student).send({}), 200);
    expect((await rowsFor(me))[0]).toMatchObject({ status: "ACTIVE", revokedAt: null });
    expect((await lessons(student)).body.data.licence.key).toMatch(/^[a-f0-9]{64}$/);

    // a staff revocation is deliberate: cancelling and re-enrolling does not undo it
    expectStatus(await withSession(api.post(`/api/v1/admin/spot-licences/${row!.id}/revoke`), admin).send({ reason: "abuse" }), 200);
    expect((await rowsFor(me))[0]).toMatchObject({ status: "REVOKED", revokeReason: "staff" });
    expectStatus(await withSession(api.delete(`/api/v1/me/enrollments/${COURSE}`), student).send(), 200);
    expectStatus(await withSession(api.post(`/api/v1/courses/${COURSE}/enroll`), student).send({}), 200);
    expect((await rowsFor(me))[0]).toMatchObject({ status: "REVOKED", revokeReason: "staff" });
    expect((await lessons(student)).body.data.licence.key).toBeNull();
    // … until staff decide otherwise
    expectStatus(await withSession(api.post(`/api/v1/admin/spot-licences/${row!.id}/restore`), admin).send({}), 200);
    expect((await lessons(student)).body.data.licence.status).toBe("ACTIVE");
  });

  it("suspending an account blocks its licences", async () => {
    await linkCourse();
    const admin = await createStaff(app, api, "admin@example.com", "ADMIN");
    const student = await signInStudent(app, api, "09120000001");
    await withSession(api.post(`/api/v1/courses/${COURSE}/enroll`), student).send({});
    const me = (await api.get("/api/v1/auth/me").set("Cookie", cookieHeader(student))).body.data.user.id as string;
    expect((await rowsFor(me))[0]!.status).toBe("ACTIVE");
    expectStatus(await withSession(api.patch(`/api/v1/users/${me}`), admin).send({ status: "SUSPENDED" }), 200);
    expect((await rowsFor(me))[0]!.status).toBe("REVOKED");
  });

  it("un-suspending the account restores the licences the suspension revoked", async () => {
    await linkCourse();
    const admin = await createStaff(app, api, "admin2@example.com", "ADMIN");
    const student = await signInStudent(app, api, "09120000002");
    await withSession(api.post(`/api/v1/courses/${COURSE}/enroll`), student).send({});
    const me = (await api.get("/api/v1/auth/me").set("Cookie", cookieHeader(student))).body.data.user.id as string;
    // suspend → the licence is revoked as "suspension"
    expectStatus(await withSession(api.patch(`/api/v1/users/${me}`), admin).send({ status: "SUSPENDED" }), 200);
    expect((await rowsFor(me))[0]!.status).toBe("REVOKED");
    expect((await rowsFor(me))[0]!.revokeReason).toBe("suspension");
    // un-suspend → the licence the suspension took comes back on its own (staff-revoked ones stay;
    // a licence revoked by a staff decision never comes back automatically — see the test below)
    expectStatus(await withSession(api.patch(`/api/v1/users/${me}`), admin).send({ status: "ACTIVE" }), 200);
    expect((await rowsFor(me))[0]!.status).toBe("ACTIVE");
  });
});

describe("/spotx (web player cookie sync)", () => {
  it("skips a still-valid cookie, rejects malformed values, rate limits and never lies about SpotPlayer", async () => {
    // a valid-looking SpotPlayer cookie (hex, expiry 24..36 in the future) needs no refresh → 204 without asking SpotPlayer
    const future = (Date.now() + 86_400_000).toString(16).padStart(12, "0");
    const valid = `${"a".repeat(24)}${future}${"b".repeat(8)}`;
    const skip = await api.get("/api/v1/spotx").set("Cookie", `raderah_sp=${valid}`);
    expect(skip.status).toBe(204);
    expect(skip.headers["set-cookie"]).toBeUndefined();

    const bad = await api.get("/api/v1/spotx").set("Cookie", "raderah_sp=not-hex; Path=/");
    expect(bad.status).toBe(400);
    expect(String(bad.headers["set-cookie"])).toMatch(/raderah_sp=;/); // cleared
    expect(bad.body.error.code).toBe(ApiErrorCode.VALIDATION_FAILED);

    // the mock provider never contacts SpotPlayer → honest 503 instead of a fake cookie
    const unavailable = await api.get("/api/v1/spotx?refresh=1");
    expect(unavailable.status).toBe(503);
    expect(unavailable.body.error.code).toBe(ApiErrorCode.SERVICE_UNAVAILABLE);
    expect(unavailable.headers["set-cookie"]).toBeUndefined();

    for (let i = 0; i < 29; i += 1) await api.get("/api/v1/spotx");
    const limited = await api.get("/api/v1/spotx");
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe(ApiErrorCode.RATE_LIMITED);
    expect(limited.headers["retry-after"]).toBeTruthy();
  });
});

