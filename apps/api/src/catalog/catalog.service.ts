import { Inject, Injectable } from "@nestjs/common";
import {
  ApiErrorCode,
  type CatalogDto,
  type CourseDto,
  type PageMeta,
  type ReviewDto,
} from "@raderah/shared";
import { ApiError, notFound, pageMeta, skipTake } from "../common/index.js";
import { AppConfigService } from "../config/index.js";
import { PrismaService } from "../prisma/index.js";
import type { Course, Prisma, Review } from "../generated/prisma/client.js";
import { ratingsFor, toCourseDto, toMajorDto } from "./catalog.mappers.js";

/** A course is visible to students only when it and its parents are live. */
export const VISIBLE_COURSE: Prisma.CourseWhereInput = {
  status: "PUBLISHED",
  major: { isActive: true },
  category: { isActive: true },
};

export const toReviewDto = (r: Review, userName: string, courseTitle?: string): ReviewDto => ({
  id: r.id,
  courseId: r.courseId,
  ...(courseTitle !== undefined ? { courseTitle } : {}),
  userName,
  rating: r.rating,
  comment: r.comment,
  status: r.status,
  rejectReason: r.rejectReason ?? null,
  createdAt: r.createdAt.toISOString(),
});

/**
 * Public catalog: majors → categories → published courses (one call for the SPA), course detail,
 * approved reviews and search.
 */
@Injectable()
export class CatalogService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AppConfigService) private readonly config: Pick<AppConfigService, "env">,
  ) {}

  /** ROOMIT_ALLOWED_HOSTS of this deployment ("" = any absolute http(s) link) */
  private get roomitHosts(): string {
    return this.config.env.ROOMIT_ALLOWED_HOSTS;
  }

  ratingsFor(courseIds: string[]): Promise<Record<string, { ratingAvg: number; ratingCount: number }>> {
    return ratingsFor(this.prisma, courseIds);
  }

  /** Active students per course (ACTIVE + COMPLETED enrollments). */
  async studentCounts(courseIds: string[]): Promise<Record<string, number>> {
    if (!courseIds.length) return {};
    const rows = await this.prisma.enrollment.groupBy({
      by: ["courseId"],
      where: { courseId: { in: courseIds }, status: { in: ["ACTIVE", "COMPLETED"] } },
      _count: { _all: true },
    });
    return Object.fromEntries(rows.map((r) => [r.courseId, r._count._all]));
  }

  /** Decorates course rows with rating + student aggregates. `includeLink` is for the staff list only. */
  async withAggregates(courses: Course[], includeLink = false): Promise<CourseDto[]> {
    const ids = courses.map((c) => c.id);
    const [ratings, counts] = await Promise.all([this.ratingsFor(ids), this.studentCounts(ids)]);
    return courses.map((c) => toCourseDto(c, ratings[c.id], counts[c.id] ?? 0, null, { includeLink, allowedHosts: this.roomitHosts }));
  }

  async catalog(): Promise<CatalogDto> {
    const majors = await this.prisma.major.findMany({
      where: { isActive: true },
      include: { cats: { where: { isActive: true }, orderBy: { sortOrder: "asc" } } },
      orderBy: { sortOrder: "asc" },
    });
    const courses = await this.prisma.course.findMany({
      where: VISIBLE_COURSE,
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    });
    const perCategory: Record<string, number> = {};
    for (const c of courses) perCategory[c.categoryId] = (perCategory[c.categoryId] ?? 0) + 1;
    const [ratings, counts] = await Promise.all([
      this.ratingsFor(courses.map((c) => c.id)),
      this.studentCounts(courses.map((c) => c.id)),
    ]);
    return {
      majors: majors.map((m) => toMajorDto(m, perCategory)),
      courses: courses.map((c) => toCourseDto(c, ratings[c.id], counts[c.id] ?? 0)),
    };
  }

  /** Published course (+ the caller's enrollment when signed in). Staff may read non-published courses. */
  async course(id: string, userId?: string, includeUnpublished = false): Promise<CourseDto> {
    const course = await this.prisma.course.findUnique({
      where: { id },
      include: { category: true, major: true },
    });
    if (!course) throw notFound("دوره");
    const visible = course.status === "PUBLISHED" && course.category.isActive && course.major.isActive;
    if (!visible && !includeUnpublished)
      throw new ApiError(ApiErrorCode.NOT_FOUND, "دوره‌ای با این نشانی پیدا نشد.");
    const [ratings, counts] = await Promise.all([this.ratingsFor([id]), this.studentCounts([id])]);
    let enrollment: CourseDto["enrollment"] = null;
    if (userId) {
      const row = await this.prisma.enrollment.findUnique({
        where: { userId_courseId: { userId, courseId: id } },
        select: { status: true, progressPct: true },
      });
      if (row) enrollment = { status: row.status, progressPct: row.progressPct };
    }
    // staff (includeUnpublished) edit the Roomit link, so they see it; a learner sees it with an active enrolment
    return toCourseDto(course, ratings[id], counts[id] ?? 0, enrollment, { includeLink: includeUnpublished, allowedHosts: this.roomitHosts });
  }

  /** Simple search over title / instructor (published only). */
  async search(q: string): Promise<CourseDto[]> {
    const trimmed = q.trim();
    if (trimmed.length < 2) return [];
    const courses = await this.prisma.course.findMany({
      where: {
        ...VISIBLE_COURSE,
        OR: [
          { title: { contains: trimmed, mode: "insensitive" } },
          { instructor: { contains: trimmed, mode: "insensitive" } },
        ],
      },
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
      take: 20,
    });
    return this.withAggregates(courses);
  }

  /** Approved reviews of a course, newest first. */
  async reviews(
    courseId: string,
    page: number,
    pageSize: number,
  ): Promise<{ items: ReviewDto[]; meta: PageMeta }> {
    // same visibility as the course page: drafts/archived courses do not exist here
    const course = await this.prisma.course.findFirst({
      where: { ...VISIBLE_COURSE, id: courseId },
      select: { id: true },
    });
    if (!course) throw notFound("دوره");
    const where: Prisma.ReviewWhereInput = { courseId, status: "APPROVED" };
    const { skip, take } = skipTake(page, pageSize);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.review.count({ where }),
      this.prisma.review.findMany({
        where,
        skip,
        take,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        include: { user: { select: { fullName: true } } },
      }),
    ]);
    return { items: rows.map((r) => toReviewDto(r, r.user.fullName)), meta: pageMeta(total, page, pageSize) };
  }
}
