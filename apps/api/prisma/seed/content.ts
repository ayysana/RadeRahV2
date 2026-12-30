/**
 * Reference content = approved public content of the platform (majors/categories, the two active
 * courses). It is inserted in every environment, always by natural key, so the published design
 * never depends on hand-entered data. Existing rows are never overwritten (edits live in the DB).
 * Demo content = development-only sample accounts/progress (never in production, never staff).
 */
import { FieldCipher } from "../../src/crypto/field-cipher.js";
import { REFERENCE_CATS, REFERENCE_COURSES, REFERENCE_MAJORS } from "./reference-catalog.js";
import { REFERENCE_ARTICLES } from "./reference-articles.js";
import { readingMinutesOf, wordCountOf } from "../../src/library/library.service.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

export async function seedReferenceContent(prisma: PrismaClient): Promise<Record<string, number>> {
  const created = { majors: 0, categories: 0, courses: 0, articles: 0 };

  // the approved magazine articles — inserted once, never overwritten (staff edits win afterwards)
  for (const a of REFERENCE_ARTICLES) {
    if (await prisma.article.findUnique({ where: { id: a.id } })) continue;
    await prisma.article.create({
      data: {
        ...a,
        tags: a.tags ?? [],
        status: "PUBLISHED",
        publishedAt: a.publishedAt ? new Date(a.publishedAt) : null,
        // reading stats are stored columns now (the public list never loads the body to compute them)
        readingMinutes: readingMinutesOf(a.body),
        wordCount: wordCountOf(a.body),
      },
    });
    created.articles += 1;
  }

  for (const m of REFERENCE_MAJORS) {
    const exists = await prisma.major.findUnique({ where: { id: m.id } });
    if (!exists) {
      await prisma.major.create({
        data: {
          id: m.id,
          title: m.title,
          enTitle: m.en ?? m.title,
          icon: m.icon ?? "layers",
          desc: m.desc ?? "",
          sortOrder: m.sortOrder,
          isActive: m.isActive ?? true,
        },
      });
      created.majors++;
    }
    for (const c of REFERENCE_CATS[m.id] ?? []) {
      const id = `${m.id}.${c.slug}`;
      if (await prisma.category.findUnique({ where: { id } })) continue;
      await prisma.category.create({
        data: {
          id,
          majorId: m.id,
          slug: c.slug,
          title: c.title,
          desc: c.desc,
          sortOrder: (REFERENCE_CATS[m.id] ?? []).indexOf(c) * 10,
        },
      });
      created.categories++;
    }
  }

  for (const c of REFERENCE_COURSES) {
    if (await prisma.course.findUnique({ where: { id: c.id } })) continue;
    await prisma.course.create({
      data: {
        id: c.id,
        majorId: c.majorId,
        categoryId: `${c.majorId}.${c.catId}`,
        title: c.title,
        hours: c.hours ?? 0,
        instructor: c.instructor ?? "",
        instructorBio: c.instructorBio ?? "",
        provider: c.provider ?? "",
        certificate: c.certificate ?? "",
        platform: c.platform ?? "",
        link: c.link ?? "",
        art: c.art ?? "GENERIC",
        intro: c.intro ?? "",
        outcomes: c.outcomes ?? [],
        audience: c.audience ?? [],
        price: 0,
        status: c.status,
        publishedAt: new Date(),
        sortOrder: c.sortOrder ?? 0,
      },
    });
    created.courses++;
  }
  return created;
}

/**
 * Development-only demo data: one student with a known phone (OTP codes are printed by the console
 * SMS provider), enrolled in the two reference courses with sample progress and reviews.
 * Staff accounts are NEVER seeded: the first admin is created with `npm run admin:invite`.
 */
export async function seedDemoContent(prisma: PrismaClient): Promise<Record<string, number>> {
  if (!process.env.FIELD_ENCRYPTION_KEY)
    throw new Error("FIELD_ENCRYPTION_KEY is required to seed demo accounts");
  const cipher = new FieldCipher(process.env.FIELD_ENCRYPTION_KEY);
  const demoPhone = cipher.encrypt("+989120000001");
  const student = await prisma.user.upsert({
    where: { phone: demoPhone },
    update: {},
    create: { phone: demoPhone, fullName: "دانش‌آموز نمونه" },
  });
  const courses = await prisma.course.findMany({
    where: { status: "PUBLISHED" },
    orderBy: { sortOrder: "asc" },
  });
  const demoItems = ["جلسهٔ نمونهٔ ۱ (نمایشی)", "جلسهٔ نمونهٔ ۲ (نمایشی)", "جلسهٔ نمونهٔ ۳ (نمایشی)"];
  const out: Record<string, number> = { demoStudents: 1, demoEnrollments: 0, demoReviews: 0 };

  for (const [i, course] of courses.entries()) {
    if (!(await prisma.courseItem.count({ where: { courseId: course.id } }))) {
      await prisma.courseItem.createMany({
        data: demoItems.map((title, k) => ({
          courseId: course.id,
          title,
          kind: "VIDEO" as const,
          sortOrder: k * 10,
          durationSec: 1800,
          isPublished: true,
        })),
      });
    }
    const enrollment = await prisma.enrollment.upsert({
      where: { userId_courseId: { userId: student.id, courseId: course.id } },
      update: {},
      create: { userId: student.id, courseId: course.id, source: "MANUAL", progressPct: i === 0 ? 33 : 0 },
    });
    if (i === 0) {
      const items = await prisma.courseItem.findMany({
        where: { courseId: course.id },
        orderBy: { sortOrder: "asc" },
      });
      await prisma.courseItemProgress.upsert({
        where: { userId_itemId: { userId: student.id, itemId: items[0]!.id } },
        update: {},
        create: {
          userId: student.id,
          itemId: items[0]!.id,
          enrollmentId: enrollment.id,
          positionSec: 1500,
          maxPositionSec: 1750,
          completedAt: new Date(),
        },
      });
      await prisma.enrollment.update({
        where: { id: enrollment.id },
        data: { lastActivityAt: new Date(Date.now() - 86_400_000) },
      });
    }
    out.demoEnrollments++;
    // one approved review (visible on the course page) and one waiting for moderation
    await prisma.review.upsert({
      where: { userId_courseId: { userId: student.id, courseId: course.id } },
      update: {},
      create:
        i === 0
          ? {
              userId: student.id,
              courseId: course.id,
              rating: 5,
              comment: "دورهٔ فوق‌العاده کاربردی بود؛ ترتیب موضوعات خیلی منطقی است.",
              status: "APPROVED",
              decidedAt: new Date(),
            }
          : {
              userId: student.id,
              courseId: course.id,
              rating: 4,
              comment: "محتوای خوبی داشت، فقط کاش جلسات کمی طولانی‌تر بودند.",
            },
    });
    out.demoReviews++;
  }
  return out;
}
