import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  ApiErrorCode,
  type EnrollmentDto,
  type EnrollmentQuery,
  type EnrollmentStatusInput,
  type LessonsDto,
  type OverviewDto,
  type PageMeta,
  type ReviewDto,
  type ReviewQuery,
  type ReviewStatus,
  type ReviewUpsertInput,
} from "@raderah/shared";
import { AuditAction, AuditService } from "../audit/index.js";
import { NotificationsService, notifyQuietly } from "../notifications/index.js";
import { toItemDto, toCourseDto, toReviewDto } from "../catalog/index.js";
import { ApiError, conflict, forbidden, invalid, notFound, pageMeta, skipTake } from "../common/index.js";
import { PrismaService } from "../prisma/index.js";
import { RateLimitService } from "../ratelimit/index.js";
import { LicencesService } from "../spotplayer/index.js";
import type { Course, Enrollment, EnrollmentSource, Prisma } from "../generated/prisma/client.js";
import type { PrincipalUser, RequestInfo } from "../auth/principal.js";

/** A video counts as watched at 90 % (seeking to the end is not "watching"). */
export const COMPLETION_RATIO = 0.9;
/** One-off grace (seconds) for clock/latency when comparing a reported position with real elapsed time. */
export const PROGRESS_CLOCK_GRACE_SEC = 15;
/** Only the time between two consecutive reports up to this gap counts as "present" (a long pause earns nothing). */
export const PROGRESS_MAX_GAP_SEC = 60;

/**
 * Enrollment, per-item progress, reviews and the student overview.
 * Progress percentages are always computed server-side from progress rows; a client can only
 * report a playback position (bounded by the item's duration).
 */
@Injectable()
export class LearningService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly rateLimit: RateLimitService,
    private readonly licences: LicencesService,
    private readonly notifications: NotificationsService,
  ) {}

  private readonly logger = new Logger(LearningService.name);

  /** Licence bookkeeping is best effort: a SpotPlayer/DB hiccup must never undo an enrolment. */
  private async licenceStep(what: string, enrollmentId: string, fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } catch (e) {
      this.logger.error(`spotplayer licence ${what} failed for enrolment ${enrollmentId}: ${(e as Error).message}`);
    }
  }

  private log(
    action: string,
    actor: PrincipalUser | { userId: string; fullName: string },
    entityType: string,
    entityId: string,
    metadata: Record<string, unknown>,
    req: RequestInfo,
  ) {
    this.audit.log({
      action,
      actorId: actor.userId,
      actorName: actor.fullName,
      entityType,
      entityId,
      metadata,
      req,
    });
  }

  /** Active (published + live parents) course or 404. */
  private async visibleCourse(courseId: string): Promise<Course> {
    const course = await this.prisma.course.findUnique({
      where: { id: courseId },
      include: { category: true, major: true },
    });
    if (!course || course.status !== "PUBLISHED" || !course.category.isActive || !course.major.isActive)
      throw notFound("دوره");
    return course;
  }

  // ---------- enrollment ----------
  /** Idempotent enrolment; re-activates a cancelled one. Paid courses wait for checkout (Phase 5). */
  async enroll(
    userId: string,
    courseId: string,
    req: RequestInfo,
    by?: PrincipalUser,
  ): Promise<EnrollmentDto> {
    const course = await this.visibleCourse(courseId);
    if (course.price > 0) {
      throw new ApiError(ApiErrorCode.PAYMENT_REQUIRED, "این دوره خرید دارد؛ از صفحهٔ دوره خرید را کامل کن.", {
        details: { courseId, price: course.price },
      });
    }
    return this.activateEnrollment(userId, course, by ? "MANUAL" : course.link ? "ROOMIT" : "MANUAL", req, by);
  }

  /**
   * Delivery of a paid order (Phase 5): called only after the payment was verified. Idempotent —
   * an active enrolment is left as it is, a cancelled one is re-activated with source PAYMENT.
   * A course unpublished after the sale is still delivered: it was paid for.
   */
  async enrollFromOrder(userId: string, courseId: string, req: RequestInfo): Promise<EnrollmentDto> {
    const course = await this.prisma.course.findUnique({ where: { id: courseId } });
    if (!course) throw notFound("دوره");
    return this.activateEnrollment(userId, course, "PAYMENT", req);
  }

  private async activateEnrollment(
    userId: string,
    course: Course,
    source: EnrollmentSource,
    req: RequestInfo,
    by?: PrincipalUser,
  ): Promise<EnrollmentDto> {
    const courseId = course.id;
    const existing = await this.prisma.enrollment.findUnique({
      where: { userId_courseId: { userId, courseId } },
    });
    if (existing?.status === "ACTIVE") return this.toEnrollmentDto(existing);
    const data = {
      status: "ACTIVE" as const,
      source,
      progressPct: existing?.status === "COMPLETED" ? existing.progressPct : 0,
      cancelledAt: null,
    };
    const enrollment = existing
      ? await this.prisma.enrollment.update({ where: { id: existing.id }, data })
      : await this.prisma.enrollment
          .create({ data: { userId, courseId, ...data } })
          .catch((e: unknown) => this.rethrowUniqueAsEnrolled(e, userId, courseId));
    if (!existing) {
      this.log(
        AuditAction.ENROLLMENT_CREATED,
        by ?? { userId, fullName: "" },
        "enrollment",
        enrollment.id,
        { userId, courseId, source, by: by?.userId },
        req,
      );
    }
    await this.licenceStep("ensure", enrollment.id, () =>
      this.licences.ensureForEnrollment(enrollment, by ?? { userId, fullName: "" }, req),
    );
    return this.toEnrollmentDto(enrollment);
  }

  /** Unique-violation race on concurrent double clicks → the existing row is the answer. */
  private async rethrowUniqueAsEnrolled(
    e: unknown,
    userId: string,
    courseId: string,
  ): Promise<never | Enrollment> {
    if (typeof e === "object" && e && "code" in e && (e as { code?: string }).code === "P2002") {
      return this.prisma.enrollment.findUniqueOrThrow({ where: { userId_courseId: { userId, courseId } } });
    }
    throw e;
  }

  async cancel(
    userId: string,
    courseId: string,
    actor: PrincipalUser,
    req: RequestInfo,
  ): Promise<{ cancelled: boolean }> {
    const enrollment = await this.prisma.enrollment.findUnique({
      where: { userId_courseId: { userId, courseId } },
    });
    if (!enrollment) throw notFound("ثبت‌نام");
    if (enrollment.status === "CANCELLED") return { cancelled: true };
    if (enrollment.source === "PAYMENT")
      throw conflict("ثبت‌نام خریداری‌شده از اینجا لغو نمی‌شود؛ با پشتیبانی تماس بگیر.");
    await this.prisma.enrollment.update({
      where: { id: enrollment.id },
      data: { status: "CANCELLED", cancelledAt: new Date() },
    });
    this.log(AuditAction.ENROLLMENT_CANCELLED, actor, "enrollment", enrollment.id, { courseId }, req);
    await this.licenceStep("revoke", enrollment.id, () =>
      this.licences.revokeForEnrollment(enrollment, actor, req, "enrolment cancelled"),
    );
    return { cancelled: true };
  }

  async mine(userId: string): Promise<EnrollmentDto[]> {
    const rows = await this.prisma.enrollment.findMany({
      where: { userId },
      orderBy: [{ lastActivityAt: { sort: "desc", nulls: "last" } }, { enrolledAt: "desc" }],
    });
    const out: EnrollmentDto[] = [];
    for (const e of rows) out.push(await this.toEnrollmentDto(e));
    return out;
  }

  async toEnrollmentDto(e: Enrollment): Promise<EnrollmentDto> {
    const [course, items, progress, rating] = await Promise.all([
      this.prisma.course.findUniqueOrThrow({ where: { id: e.courseId } }),
      this.prisma.courseItem.findMany({ where: { courseId: e.courseId }, orderBy: { sortOrder: "asc" } }),
      this.prisma.courseItemProgress.findMany({ where: { enrollmentId: e.id } }),
      this.prisma.review.aggregate({
        where: { courseId: e.courseId, status: "APPROVED" },
        _avg: { rating: true },
        _count: { _all: true },
      }),
    ]);
    const byItem = new Map(progress.map((p) => [p.itemId, p]));
    const ratingAgg = {
      ratingAvg: Math.round((rating._avg.rating ?? 0) * 10) / 10,
      ratingCount: rating._count._all,
    };
    return {
      id: e.id,
      courseId: e.courseId,
      course: toCourseDto(course, ratingAgg, 0),
      status: e.status,
      source: e.source,
      progressPct: e.progressPct,
      enrolledAt: e.enrolledAt.toISOString(),
      completedAt: e.completedAt?.toISOString() ?? null,
      lastActivityAt: e.lastActivityAt?.toISOString() ?? null,
      items: items.filter((i) => i.isPublished).map((i) => toItemDto(i, byItem.get(i.id))),
    };
  }

  async overview(userId: string): Promise<OverviewDto> {
    const enrollments = await this.prisma.enrollment.findMany({
      where: { userId },
      include: { course: { select: { title: true } } },
    });
    const active = enrollments.filter((e) => e.status !== "CANCELLED");
    const [reviews, pending] = await Promise.all([
      this.prisma.review.count({ where: { userId } }),
      this.prisma.review.count({ where: { userId, status: "PENDING" } }),
    ]);
    const recent = [...active]
      .sort(
        (a, b) =>
          (b.lastActivityAt?.getTime() ?? b.enrolledAt.getTime()) -
          (a.lastActivityAt?.getTime() ?? a.enrolledAt.getTime()),
      )
      .slice(0, 5)
      .map((e) => ({
        courseId: e.courseId,
        title: e.course.title,
        progressPct: e.progressPct,
        lastActivityAt: e.lastActivityAt?.toISOString() ?? null,
      }));
    return {
      enrollments: active.filter((e) => e.status === "ACTIVE").length,
      completed: active.filter((e) => e.status === "COMPLETED").length,
      avgProgress: active.length
        ? Math.round(active.reduce((s, e) => s + e.progressPct, 0) / active.length)
        : 0,
      reviews,
      pendingReviews: pending,
      recent,
    };
  }

  // ---------- progress ----------
  /** Records a playback position and recomputes the enrollment percentage in one transaction. */
  async recordProgress(
    userId: string,
    itemId: string,
    positionSec: number,
    actor: PrincipalUser,
    req: RequestInfo,
  ): Promise<{ progressPct: number; completed: boolean; itemCompleted: boolean }> {
    const item = await this.prisma.courseItem.findUnique({
      where: { id: itemId },
      include: { course: true },
    });
    if (!item || !item.isPublished) throw notFound("آیتم");
    const enrollment = await this.prisma.enrollment.findUnique({
      where: { userId_courseId: { userId, courseId: item.courseId } },
    });
    if (!enrollment) throw forbidden("برای ثبت پیشرفت اول در دوره ثبت‌نام کن.");
    if (enrollment.status !== "ACTIVE" && enrollment.status !== "COMPLETED")
      throw forbidden("ثبت‌نامت فعال نیست.");
    // the server bounds the position: never beyond the item's duration (+15 s tolerance)
    const bounded = item.durationSec > 0 ? Math.min(positionSec, item.durationSec + 15) : positionSec;
    // a position far past the end is not a credible "watched to the end" signal (seeking ≠ watching)
    const credible = item.durationSec <= 0 || positionSec <= item.durationSec + 60;

    const result = await this.prisma.transaction(async (tx) => {
      const prev = await tx.courseItemProgress.findUnique({ where: { userId_itemId: { userId, itemId } } });
      // A timed item (video) can only be as far as the time the learner was actually present: the
      // gap since the previous report, capped at PROGRESS_MAX_GAP_SEC (+ a one-off grace). No player
      // reports watch time to us, so this heartbeat clock is the only credible one, and a long pause
      // earns nothing. Items without a duration (file/quiz/external session) are "done" once opened.
      const now = Date.now();
      const gap = prev?.lastReportAt
        ? Math.min(Math.max(0, Math.floor((now - prev.lastReportAt.getTime()) / 1000)), PROGRESS_MAX_GAP_SEC)
        : 0;
      const accumulatedSec = (prev?.accumulatedSec ?? 0) + gap;
      const elapsed = accumulatedSec + PROGRESS_CLOCK_GRACE_SEC;
      const position = item.durationSec > 0 ? Math.min(bounded, Math.max(elapsed, prev?.maxPositionSec ?? 0)) : bounded;
      const itemCompleted =
        credible && (item.durationSec > 0 ? position >= Math.ceil(item.durationSec * COMPLETION_RATIO) : true);
      // furthest point reached never goes back; completion is permanent
      const completedAt = prev?.completedAt ?? (itemCompleted ? new Date() : null);
      await tx.courseItemProgress.upsert({
        where: { userId_itemId: { userId, itemId } },
        create: {
          userId,
          itemId,
          enrollmentId: enrollment.id,
          positionSec: position,
          maxPositionSec: position,
          completedAt,
          openedAt: new Date(),
          accumulatedSec,
          lastReportAt: new Date(),
        },
        update: {
          positionSec: position,
          maxPositionSec: Math.max(position, prev?.maxPositionSec ?? 0),
          completedAt,
          accumulatedSec,
          lastReportAt: new Date(),
        },
      });
      const items = await tx.courseItem.findMany({ where: { courseId: item.courseId, isPublished: true } });
      const rows = await tx.courseItemProgress.findMany({ where: { enrollmentId: enrollment.id } });
      const completed = new Set(rows.filter((r) => r.completedAt).map((r) => r.itemId));
      const pct = items.length
        ? Math.floor((100 * items.filter((i) => completed.has(i.id)).length) / items.length)
        : 0;
      const allDone = items.length > 0 && items.every((i) => completed.has(i.id));
      await tx.enrollment.update({
        where: { id: enrollment.id },
        data: {
          progressPct: pct,
          lastActivityAt: new Date(),
          ...(allDone && enrollment.status !== "COMPLETED"
            ? { status: "COMPLETED", completedAt: new Date() }
            : {}),
        },
      });
      return { pct, allDone, itemCompleted };
    });
    if (result.allDone && enrollment.status !== "COMPLETED") {
      this.log(
        AuditAction.COURSE_COMPLETED,
        actor,
        "enrollment",
        enrollment.id,
        { courseId: item.courseId },
        req,
      );
    }
    return { progressPct: result.pct, completed: result.allDone, itemCompleted: result.itemCompleted };
  }

  // ---------- lessons (Phase 3: hosted video + other items) ----------
  /**
   * Everything the learner page needs for one course: its items with the learner's progress and the
   * SpotPlayer licence (key included only while it works). Opening the page also retries a licence
   * that failed to issue earlier.
   */
  async lessons(userId: string, courseId: string, actor: PrincipalUser, req: RequestInfo): Promise<LessonsDto> {
    const course = await this.visibleCourse(courseId);
    const enrollment = await this.prisma.enrollment.findUnique({
      where: { userId_courseId: { userId, courseId } },
    });
    if (!enrollment) throw forbidden("برای دیدن درس‌های دوره اول در آن ثبت‌نام کن.");
    if (enrollment.status !== "ACTIVE" && enrollment.status !== "COMPLETED")
      throw forbidden("ثبت‌نامت فعال نیست.");
    let licence: LessonsDto["licence"] = null;
    if (course.spotCourseIds.length > 0) {
      await this.licenceStep("ensure", enrollment.id, () => this.licences.ensureForEnrollment(enrollment, actor, req));
      licence = await this.licences.forKey(userId, courseId, enrollment.id);
    }
    const [items, rows] = await Promise.all([
      this.prisma.courseItem.findMany({ where: { courseId, isPublished: true }, orderBy: { sortOrder: "asc" } }),
      this.prisma.courseItemProgress.findMany({ where: { enrollmentId: enrollment.id } }),
    ]);
    const progress = new Map(rows.map((r) => [r.itemId, r]));
    return {
      course: { id: course.id, title: course.title },
      enrollment: { id: enrollment.id, status: enrollment.status, progressPct: enrollment.progressPct },
      licence,
      items: items.map((i) => {
        const p = progress.get(i.id);
        return {
          id: i.id,
          title: i.title,
          kind: i.kind,
          sortOrder: i.sortOrder,
          durationSec: i.durationSec,
          spotItemId: i.spotItemId ?? null,
          externalUrl: i.externalUrl ?? null,
          completed: !!p?.completedAt,
          positionSec: p?.positionSec ?? 0,
          maxPositionSec: p?.maxPositionSec ?? 0,
        };
      }),
    };
  }

  // ---------- reviews ----------
  /** Reviews need a live enrolment (not cancelled) in a course that is visible now. */
  private async assertEnrolled(userId: string, courseId: string): Promise<void> {
    await this.visibleCourse(courseId); // 404 for drafts/archived
    const enrollment = await this.prisma.enrollment.findUnique({
      where: { userId_courseId: { userId, courseId } },
      select: { id: true, status: true },
    });
    if (!enrollment || (enrollment.status !== "ACTIVE" && enrollment.status !== "COMPLETED"))
      throw forbidden("فقط دانش‌آموزان ثبت‌نام‌شده در این دوره می‌توانند نظر بدهند.");
  }

  /** One review per student per course; every (re)submission goes back to PENDING. */
  async upsertReview(
    userId: string,
    courseId: string,
    input: ReviewUpsertInput,
    actor: PrincipalUser,
    req: RequestInfo,
  ): Promise<ReviewDto> {
    await this.assertEnrolled(userId, courseId);
    const limit = await this.rateLimit.consume(`review:${userId}`, 10, 3600);
    if (!limit.allowed) {
      throw new ApiError(
        ApiErrorCode.RATE_LIMITED,
        "نظرت ذخیره شد اما تا یک ساعت دیگر نمی‌توانی دوباره ویرایشش کنی.",
        { details: { retryAfterSeconds: limit.retryAfterSeconds } },
      );
    }
    const review = await this.prisma.review.upsert({
      where: { userId_courseId: { userId, courseId } },
      create: { userId, courseId, rating: input.rating, comment: input.comment },
      update: {
        rating: input.rating,
        comment: input.comment,
        status: "PENDING",
        decidedAt: null,
        decidedById: null,
        rejectReason: null,
      },
      include: { user: { select: { fullName: true } } },
    });
    this.log(
      AuditAction.REVIEW_SUBMITTED,
      actor,
      "review",
      review.id,
      { courseId, rating: input.rating },
      req,
    );
    return toReviewDto(review, review.user.fullName);
  }

  async deleteReview(
    userId: string,
    courseId: string,
    actor: PrincipalUser,
    req: RequestInfo,
  ): Promise<{ deleted: boolean }> {
    const review = await this.prisma.review.findUnique({ where: { userId_courseId: { userId, courseId } } });
    if (!review) throw notFound("نظر");
    await this.prisma.review.delete({ where: { id: review.id } });
    this.log(AuditAction.REVIEW_DELETED, actor, "review", review.id, { courseId }, req);
    return { deleted: true };
  }

  async myReviews(userId: string): Promise<ReviewDto[]> {
    const rows = await this.prisma.review.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      include: { user: { select: { fullName: true } }, course: { select: { title: true } } },
    });
    return rows.map((r) => toReviewDto(r, r.user.fullName, r.course.title));
  }

  async listReviews(query: ReviewQuery): Promise<{ items: ReviewDto[]; meta: PageMeta }> {
    const where: Prisma.ReviewWhereInput = {};
    if (query.status) where.status = query.status;
    if (query.courseId) where.courseId = query.courseId;
    if (query.q) where.comment = { contains: query.q.trim(), mode: "insensitive" };
    const { skip, take } = skipTake(query.page, query.pageSize);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.review.count({ where }),
      this.prisma.review.findMany({
        where,
        skip,
        take,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        include: { user: { select: { fullName: true } }, course: { select: { title: true } } },
      }),
    ]);
    return {
      items: rows.map((r) => toReviewDto(r, r.user.fullName, r.course.title)),
      meta: pageMeta(total, query.page, query.pageSize),
    };
  }

  async moderateReview(
    id: string,
    status: ReviewStatus,
    reason: string | undefined,
    actor: PrincipalUser,
    req: RequestInfo,
  ): Promise<ReviewDto> {
    const review = await this.prisma.review.findUnique({
      where: { id },
      include: { user: { select: { fullName: true } }, course: { select: { title: true } } },
    });
    if (!review) throw notFound("نظر");
    if (status === "REJECTED" && !reason?.trim()) throw invalid("دلیل رد نظر را بنویس.");
    const updated = await this.prisma.review.update({
      where: { id },
      data: {
        status,
        decidedAt: new Date(),
        decidedById: actor.userId,
        rejectReason: status === "REJECTED" ? reason!.trim() : null,
      },
      include: { user: { select: { fullName: true } } },
    });
    this.log(AuditAction.REVIEW_MODERATED, actor, "review", id, { courseId: review.courseId, status }, req);
    await notifyQuietly(this.notifications, this.logger, "review decided", review.userId, {
      kind: "REVIEW_DECIDED",
      title:
        status === "APPROVED"
          ? "نظر شما تأیید شد"
          : status === "REJECTED"
            ? "نظر شما تأیید نشد"
            : "نظر شما در دست بررسی است",
      body:
        status === "APPROVED"
          ? `نظر شما دربارهٔ «${review.course.title}» تأیید و در صفحهٔ دوره منتشر شد. ممنون!`
          : status === "REJECTED"
            ? `نظر شما دربارهٔ «${review.course.title}» تأیید نشد. دلیل: ${reason!.trim()}`
            : `نظر شما دربارهٔ «${review.course.title}» دوباره در دست بررسی است.`,
      link: "/dashboard",
    });
    return toReviewDto(updated, updated.user.fullName);
  }

  // ---------- administration ----------
  async listEnrollments(
    query: EnrollmentQuery,
  ): Promise<{
    items: Array<{
      id: string;
      user: { id: string; fullName: string };
      courseId: string;
      courseTitle: string;
      status: string;
      source: string;
      progressPct: number;
      enrolledAt: string;
      completedAt: string | null;
    }>;
    meta: PageMeta;
  }> {
    const where: Prisma.EnrollmentWhereInput = {};
    if (query.courseId) where.courseId = query.courseId;
    if (query.userId) where.userId = query.userId;
    if (query.status) where.status = query.status;
    if (query.q) where.user = { fullName: { contains: query.q.trim(), mode: "insensitive" } };
    const { skip, take } = skipTake(query.page, query.pageSize);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.enrollment.count({ where }),
      this.prisma.enrollment.findMany({
        where,
        skip,
        take,
        orderBy: { enrolledAt: "desc" },
        include: { user: { select: { id: true, fullName: true } }, course: { select: { title: true } } },
      }),
    ]);
    return {
      items: rows.map((e) => ({
        id: e.id,
        user: e.user,
        courseId: e.courseId,
        courseTitle: e.course.title,
        status: e.status,
        source: e.source,
        progressPct: e.progressPct,
        enrolledAt: e.enrolledAt.toISOString(),
        completedAt: e.completedAt?.toISOString() ?? null,
      })),
      meta: pageMeta(total, query.page, query.pageSize),
    };
  }

  async manualEnroll(
    targetUserId: string,
    courseId: string,
    actor: PrincipalUser,
    req: RequestInfo,
  ): Promise<EnrollmentDto> {
    const user = await this.prisma.user.findUnique({ where: { id: targetUserId } });
    if (!user) throw notFound("کاربر");
    if (user.role !== "STUDENT") throw invalid("ثبت‌نام فقط برای حساب‌های دانش‌آموزی است.");
    return this.enroll(targetUserId, courseId, req, actor);
  }

  async setEnrollmentStatus(
    id: string,
    input: EnrollmentStatusInput,
    actor: PrincipalUser,
    req: RequestInfo,
  ): Promise<{ id: string; status: string }> {
    const enrollment = await this.prisma.enrollment.findUnique({ where: { id } });
    if (!enrollment) throw notFound("ثبت‌نام");
    const status = input.status;
    const updated = await this.prisma.enrollment.update({
      where: { id },
      data: {
        status,
        cancelledAt: status === "CANCELLED" ? new Date() : null,
        completedAt:
          status === "COMPLETED"
            ? (enrollment.completedAt ?? new Date())
            : status === "CANCELLED"
              ? null
              : enrollment.completedAt,
      },
    });
    this.log(
      AuditAction.ENROLLMENT_STATUS_CHANGED,
      actor,
      "enrollment",
      id,
      { courseId: enrollment.courseId, status, userId: enrollment.userId },
      req,
    );
    const ref = { userId: enrollment.userId, courseId: enrollment.courseId, id: enrollment.id };
    if (status === "CANCELLED") {
      await this.licenceStep("revoke", id, () => this.licences.revokeForEnrollment(ref, actor, req, "enrolment cancelled by staff"));
    } else {
      await this.licenceStep("restore", id, () => this.licences.restoreForEnrollment(ref, actor, req));
      await this.licenceStep("ensure", id, () => this.licences.ensureForEnrollment(ref, actor, req));
    }
    return { id, status: updated.status };
  }
}
