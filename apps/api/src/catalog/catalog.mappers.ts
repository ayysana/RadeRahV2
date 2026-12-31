import {
  type AutoTopicDto,
  type CatDto,
  type CourseDto,
  type CourseItemDto,
  type EnrollmentStatus,
  type MajorDto,
  type RatingAgg,
  roomitHostAllowed,
} from "@raderah/shared";
import type { AutoTopic, Category, Course, CourseItem, CourseItemProgress, Major } from "../generated/prisma/client.js";
import type { PrismaService } from "../prisma/prisma.service.js";

export type StudentCounts = Record<string, number>;

export const toCatDto = (cat: Category, courseCount: number): CatDto => ({
  id: cat.id,
  slug: cat.slug,
  title: cat.title,
  desc: cat.desc,
  courseCount,
  isActive: cat.isActive,
});

export const toMajorDto = (
  major: Major & { cats: Category[] },
  counts: Record<string, number>,
): MajorDto => ({
  id: major.id,
  title: major.title,
  en: major.enTitle,
  icon: major.icon,
  desc: major.desc,
  isActive: major.isActive,
  cats: major.cats.map((c) => toCatDto(c, counts[c.id] ?? 0)),
});

export const toItemDto = (item: CourseItem, progress?: CourseItemProgress | null): CourseItemDto => ({
  id: item.id,
  title: item.title,
  kind: item.kind,
  sortOrder: item.sortOrder,
  durationSec: item.durationSec,
  isPublished: item.isPublished,
  spotItemId: item.spotItemId ?? null,
  externalUrl: item.externalUrl ?? null,
  progress: progress
    ? {
        positionSec: progress.positionSec,
        maxPositionSec: progress.maxPositionSec,
        completedAt: progress.completedAt?.toISOString() ?? null,
        updatedAt: progress.updatedAt.toISOString(),
      }
    : null,
});

/** Approved-review aggregate per course (one GROUP BY for a whole list). */
export async function ratingsFor(
  prisma: PrismaService,
  courseIds: string[],
): Promise<Record<string, RatingAgg>> {
  if (!courseIds.length) return {};
  const rows = await prisma.review.groupBy({
    by: ["courseId"],
    where: { status: "APPROVED", courseId: { in: courseIds } },
    _avg: { rating: true },
    _count: { _all: true },
  });
  return Object.fromEntries(
    rows.map((r) => [
      r.courseId,
      { ratingAvg: Math.round((r._avg.rating ?? 0) * 10) / 10, ratingCount: r._count._all },
    ]),
  );
}

/**
 * Who may see the Roomit link: staff (the editor must be able to change it) and the signed-in learner
 * for their own ACTIVE/COMPLETED enrolment. Every other caller — the public catalog, an anonymous
 * course page, a cancelled enrolment — gets an empty `link` and only `hasLink`.
 */
export const maySeeLink = (
  enrollment: { status: EnrollmentStatus } | null | undefined,
  includeLink: boolean,
): boolean =>
  includeLink ||
  (!!enrollment && (enrollment.status === "ACTIVE" || enrollment.status === "COMPLETED"));

/**
 * The link a caller may use: only for the people `maySeeLink` allows, and only when it passes the
 * deployment's Roomit host allow-list (legacy or hand-edited data is not trusted on read either).
 */
export const visibleLink = (course: Course, maySee: boolean, allowedHosts: string): string =>
  maySee && roomitHostAllowed(course.link, allowedHosts) ? course.link : "";

export function toCourseDto(
  course: Course,
  rating: RatingAgg | undefined,
  studentCount: number,
  enrollment: { status: EnrollmentStatus; progressPct: number } | null = null,
  opts: { includeLink?: boolean; allowedHosts?: string } = {},
): CourseDto {
  const maySee = maySeeLink(enrollment, opts.includeLink === true);
  return {
    id: course.id,
    title: course.title,
    majorId: course.majorId,
    catId: course.categoryId.split(".")[1] ?? course.categoryId,
    hours: course.hours,
    instructor: course.instructor,
    instructorBio: course.instructorBio,
    provider: course.provider,
    certificate: course.certificate,
    platform: course.platform,
    // the meeting URL is private to the people allowed above; everybody else only learns whether one exists
    link: visibleLink(course, maySee, opts.allowedHosts ?? ""),
    hasLink: !!course.link,
    art: course.art,
    intro: course.intro,
    outcomes: course.outcomes,
    audience: course.audience,
    price: course.price,
    status: course.status,
    publishedAt: course.publishedAt?.toISOString() ?? null,
    spotCourseIds: course.spotCourseIds,
    ratingAvg: rating?.ratingAvg ?? 0,
    ratingCount: rating?.ratingCount ?? 0,
    studentCount,
    enrollment,
  };
}

/** An automotive topic; `course` is filled only when the linked course is visible to students. */
export const toAutoTopicDto = (t: AutoTopic, course: AutoTopicDto["course"] | null): AutoTopicDto => ({
  id: t.id,
  title: t.title,
  desc: t.desc,
  sortOrder: t.sortOrder,
  isActive: t.isActive,
  courseId: t.courseId,
  course,
  updatedAt: t.updatedAt.toISOString(),
});
