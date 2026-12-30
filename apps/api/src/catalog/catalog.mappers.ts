import type {
  CatDto,
  CourseDto,
  CourseItemDto,
  EnrollmentStatus,
  MajorDto,
  RatingAgg,
} from "@raderah/shared";
import type { Category, Course, CourseItem, CourseItemProgress, Major } from "../generated/prisma/client.js";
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

export function toCourseDto(
  course: Course,
  rating: RatingAgg | undefined,
  studentCount: number,
  enrollment: { status: EnrollmentStatus; progressPct: number } | null = null,
): CourseDto {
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
    link: course.link,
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
