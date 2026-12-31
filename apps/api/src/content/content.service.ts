import { Inject, Injectable } from "@nestjs/common";
import {
  type CategoryUpdateInput,
  type CategoryUpsertInput,
  type CourseAdminQuery,
  type CourseDto,
  type CourseItemDto,
  type CourseItemInput,
  type CourseUpdateInput,
  type CourseUpsertInput,
  type MajorDto,
  type MajorUpdateInput,
  type MajorUpsertInput,
  roomitHostAllowed,
} from "@raderah/shared";
import { AuditAction, AuditService } from "../audit/index.js";
import { toCatDto, toItemDto, toMajorDto } from "../catalog/catalog.mappers.js";
import { CatalogService } from "../catalog/catalog.service.js";
import { AppConfigService } from "../config/index.js";
import { conflict, invalid, notFound } from "../common/index.js";
import { PrismaService } from "../prisma/index.js";
import type { Prisma } from "../generated/prisma/client.js";
import type { PrincipalUser, RequestInfo } from "../auth/principal.js";

/**
 * Staff content management (majors, categories, courses, items). Ids/slugs are immutable after
 * creation; every mutation is audited; anything that has dependent data (courses under a category,
 * enrollments under a course) cannot be deleted — it is archived instead.
 */
@Injectable()
export class ContentService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    private readonly catalog: CatalogService,
    private readonly audit: AuditService,
    @Inject(AppConfigService) private readonly config: Pick<AppConfigService, "env">,
  ) {}

  /**
   * A Roomit link is already an absolute http(s) URL (schema); with ROOMIT_ALLOWED_HOSTS configured it
   * must also sit on one of those hosts — a mistyped or foreign link is refused here instead of
   * silently staying invisible to learners later.
   */
  private assertRoomitHost(link: string | undefined): void {
    if (link === undefined || roomitHostAllowed(link, this.config.env.ROOMIT_ALLOWED_HOSTS)) return;
    throw invalid("لینک رومیت باید به دامنهٔ مجاز پلتفرم اشاره کند.", { link: "دامنهٔ این لینک در فهرست مجاز رومیت نیست" });
  }

  private log(
    action: string,
    actor: PrincipalUser,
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

  // ---------- majors ----------
  async listMajors(): Promise<MajorDto[]> {
    const majors = await this.prisma.major.findMany({
      include: { cats: { orderBy: { sortOrder: "asc" } } },
      orderBy: { sortOrder: "asc" },
    });
    const counts = await this.prisma.course.groupBy({
      by: ["categoryId"],
      where: { status: { not: "ARCHIVED" } },
      _count: { _all: true },
    });
    const per = Object.fromEntries(counts.map((c) => [c.categoryId, c._count._all]));
    return majors.map((m) => ({
      ...toMajorDto(m, per),
      cats: m.cats.map((c) => toCatDto(c, per[c.id] ?? 0)),
    }));
  }

  async createMajor(input: MajorUpsertInput, actor: PrincipalUser, req: RequestInfo): Promise<MajorDto> {
    if (await this.prisma.major.findUnique({ where: { id: input.id } }))
      throw conflict("رشته‌ای با این نشانی وجود دارد.");
    const { en, ...rest } = input;
    const major = await this.prisma.major.create({
      data: {
        ...rest,
        icon: input.icon ?? "layers",
        desc: input.desc ?? "",
        isActive: input.isActive ?? true,
        enTitle: en ?? input.title,
      },
      include: { cats: true },
    });
    this.log(AuditAction.CONTENT_MAJOR_CREATED, actor, "major", major.id, { title: major.title }, req);
    return toMajorDto(major, {});
  }

  async updateMajor(
    id: string,
    patch: MajorUpdateInput,
    actor: PrincipalUser,
    req: RequestInfo,
  ): Promise<MajorDto> {
    const major = await this.prisma.major.findUnique({ where: { id }, include: { cats: true } });
    if (!major) throw notFound("رشته");
    const { id: _id, en, ...rest } = patch; // the id is the immutable primary key
    void _id;
    const updated = await this.prisma.major.update({
      where: { id },
      data: { ...rest, ...(en !== undefined ? { enTitle: en } : {}) },
      include: { cats: { orderBy: { sortOrder: "asc" } } },
    });
    this.log(AuditAction.CONTENT_MAJOR_UPDATED, actor, "major", id, { fields: Object.keys(patch) }, req);
    return toMajorDto(updated, {});
  }

  async deleteMajor(id: string, actor: PrincipalUser, req: RequestInfo): Promise<{ deleted: boolean }> {
    const major = await this.prisma.major.findUnique({
      where: { id },
      include: { _count: { select: { courses: true } } },
    });
    if (!major) throw notFound("رشته");
    if (major._count.courses > 0) throw conflict("این رشته دوره دارد؛ اول دوره‌هایش را حذف یا منتقل کن.");
    await this.prisma.major.delete({ where: { id } });
    this.log(AuditAction.CONTENT_MAJOR_DELETED, actor, "major", id, { title: major.title }, req);
    return { deleted: true };
  }

  // ---------- categories ----------
  async createCategory(
    input: CategoryUpsertInput,
    actor: PrincipalUser,
    req: RequestInfo,
  ): Promise<{ id: string }> {
    const major = await this.prisma.major.findUnique({ where: { id: input.majorId } });
    if (!major) throw notFound("رشته");
    const id = `${input.majorId}.${input.slug}`;
    if (await this.prisma.category.findUnique({ where: { id } }))
      throw conflict("این شاخه قبلاً برای این رشته ثبت شده است.");
    await this.prisma.category.create({
      data: {
        id,
        majorId: input.majorId,
        slug: input.slug,
        title: input.title,
        desc: input.desc ?? "",
        isActive: input.isActive ?? true,
        sortOrder: input.sortOrder,
      },
    });
    this.log(
      AuditAction.CONTENT_CATEGORY_CREATED,
      actor,
      "category",
      id,
      { title: input.title, majorId: input.majorId },
      req,
    );
    return { id };
  }

  async updateCategory(
    id: string,
    patch: CategoryUpdateInput,
    actor: PrincipalUser,
    req: RequestInfo,
  ): Promise<{ id: string }> {
    const category = await this.prisma.category.findUnique({ where: { id } });
    if (!category) throw notFound("شاخه");
    const { majorId: _ignored, slug: _slug, ...rest } = patch; // parent + slug are immutable
    void _ignored;
    void _slug;
    await this.prisma.category.update({ where: { id }, data: rest });
    this.log(AuditAction.CONTENT_CATEGORY_UPDATED, actor, "category", id, { fields: Object.keys(rest) }, req);
    return { id };
  }

  async deleteCategory(id: string, actor: PrincipalUser, req: RequestInfo): Promise<{ deleted: boolean }> {
    const category = await this.prisma.category.findUnique({
      where: { id },
      include: { _count: { select: { courses: true } } },
    });
    if (!category) throw notFound("شاخه");
    if (category._count.courses > 0) throw conflict("این شاخه دوره دارد؛ اول دوره‌هایش را حذف یا منتقل کن.");
    await this.prisma.category.delete({ where: { id } });
    this.log(AuditAction.CONTENT_CATEGORY_DELETED, actor, "category", id, { title: category.title }, req);
    return { deleted: true };
  }

  // ---------- courses ----------
  async listCourses(
    query: CourseAdminQuery,
  ): Promise<{
    items: CourseDto[];
    meta: { page: number; pageSize: number; total: number; totalPages: number };
  }> {
    const where: Prisma.CourseWhereInput = {};
    if (query.status) where.status = query.status;
    if (query.majorId) where.majorId = query.majorId;
    if (query.categoryId) where.categoryId = query.categoryId;
    if (query.q) where.title = { contains: query.q.trim(), mode: "insensitive" };
    const { skip, take } = { skip: (query.page - 1) * query.pageSize, take: query.pageSize };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.course.count({ where }),
      this.prisma.course.findMany({ where, skip, take, orderBy: [{ createdAt: "desc" }, { id: "asc" }] }),
    ]);
    // the staff list feeds the editor: the Roomit link is needed there to change it
    const items = await this.catalog.withAggregates(rows, true);
    return {
      items,
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }

  async adminCourse(id: string): Promise<CourseDto> {
    return this.catalog.course(id, undefined, true);
  }

  private async resolveCategory(majorId: string, catId: string): Promise<string> {
    const categoryId = `${majorId}.${catId}`;
    const category = await this.prisma.category.findUnique({ where: { id: categoryId } });
    if (!category) throw notFound("شاخه");
    return categoryId;
  }

  async createCourse(input: CourseUpsertInput, actor: PrincipalUser, req: RequestInfo): Promise<CourseDto> {
    const { catId, ...rest } = input;
    void catId;
    this.assertRoomitHost(rest.link);
    const categoryId = await this.resolveCategory(input.majorId, input.catId);
    if (await this.prisma.course.findUnique({ where: { id: input.id } }))
      throw conflict("دوره‌ای با این نشانی وجود دارد.");
    const course = await this.prisma.course.create({
      data: {
        id: rest.id,
        majorId: rest.majorId,
        categoryId,
        title: rest.title,
        hours: rest.hours ?? 0,
        instructor: rest.instructor ?? "",
        instructorBio: rest.instructorBio ?? "",
        provider: rest.provider ?? "",
        certificate: rest.certificate ?? "",
        platform: rest.platform ?? "",
        link: rest.link ?? "",
        art: rest.art ?? "GENERIC",
        intro: rest.intro ?? "",
        outcomes: rest.outcomes ?? [],
        audience: rest.audience ?? [],
        price: rest.price ?? 0,
        status: rest.status ?? "DRAFT",
        sortOrder: rest.sortOrder,
        spotCourseIds: rest.spotCourseIds ?? [],
        publishedAt: rest.status === "PUBLISHED" ? new Date() : null,
      },
    });
    this.log(
      AuditAction.CONTENT_COURSE_CREATED,
      actor,
      "course",
      course.id,
      { title: course.title, status: course.status },
      req,
    );
    return this.catalog.course(course.id, undefined, true);
  }

  async updateCourse(
    id: string,
    patch: CourseUpdateInput,
    actor: PrincipalUser,
    req: RequestInfo,
  ): Promise<CourseDto> {
    const course = await this.prisma.course.findUnique({ where: { id } });
    if (!course) throw notFound("دوره");
    // id is the immutable primary key; majorId is a relation here and is applied through `major`
    const { catId, id: _id, majorId: _majorId, ...rest } = patch;
    void _id;
    const data: Prisma.CourseUpdateInput = { ...rest };
    if (catId !== undefined || (_majorId !== undefined && _majorId !== course.majorId)) {
      const majorId = _majorId ?? course.majorId;
      data.category = {
        connect: { id: await this.resolveCategory(majorId, catId ?? course.categoryId.split(".")[1]!) },
      };
      data.major = { connect: { id: majorId } };
    }
    if (patch.status === "PUBLISHED" && !course.publishedAt) data.publishedAt = new Date(); // first publication time is kept forever
    if (patch.link !== undefined) this.assertRoomitHost(patch.link);
    const updated = await this.prisma.course.update({
      where: { id },
      data,
      include: { category: true, major: true },
    });
    // audit with the VALUES, not only the field names — an EDITOR can change price/spotCourseIds
    // (content authority), so the trail must carry the actual before/after: a price change with
    // no values in the audit row is an accusation nobody can verify afterwards
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const key of Object.keys(patch)) {
      if (key === "id") continue;
      const from = (course as unknown as Record<string, unknown>)[key];
      const to = (updated as unknown as Record<string, unknown>)[key];
      if (JSON.stringify(from) !== JSON.stringify(to)) changes[key] = { from, to };
    }
    this.log(
      AuditAction.CONTENT_COURSE_UPDATED,
      actor,
      "course",
      id,
      { fields: Object.keys(patch), changes, status: updated.status },
      req,
    );
    return this.catalog.course(id, undefined, true);
  }

  async deleteCourse(id: string, actor: PrincipalUser, req: RequestInfo): Promise<{ deleted: boolean }> {
    const course = await this.prisma.course.findUnique({
      where: { id },
      include: { _count: { select: { enrollments: true } } },
    });
    if (!course) throw notFound("دوره");
    if (course._count.enrollments > 0)
      throw conflict("این دوره ثبت‌نام دارد؛ به‌جای حذف آن را «بایگانی» کن.");
    await this.prisma.course.delete({ where: { id } });
    this.log(AuditAction.CONTENT_COURSE_DELETED, actor, "course", id, { title: course.title }, req);
    return { deleted: true };
  }

  // ---------- items ----------
  async listItems(courseId: string): Promise<CourseItemDto[]> {
    const course = await this.prisma.course.findUnique({ where: { id: courseId }, select: { id: true } });
    if (!course) throw notFound("دوره");
    const items = await this.prisma.courseItem.findMany({
      where: { courseId },
      orderBy: { sortOrder: "asc" },
    });
    return items.map((i) => toItemDto(i));
  }

  /** Replaces the item list of a course atomically (ids keep existing rows, the rest are created; missing rows are deleted). */
  async replaceItems(
    courseId: string,
    input: CourseItemInput[],
    actor: PrincipalUser,
    req: RequestInfo,
  ): Promise<CourseItemDto[]> {
    const course = await this.prisma.course.findUnique({
      where: { id: courseId },
      select: { id: true, title: true },
    });
    if (!course) throw notFound("دوره");
    const ids = input.map((i) => i.id).filter((id): id is string => !!id);
    if (new Set(ids).size !== ids.length) throw conflict("شناسه‌های آیتم‌ها تکراری است.");
    const existing = await this.prisma.courseItem.findMany({ where: { courseId }, select: { id: true } });
    const existingIds = new Set(existing.map((e) => e.id));
    for (const id of ids) if (!existingIds.has(id)) throw notFound("آیتم");

    await this.prisma.transaction(async (tx) => {
      await tx.courseItem.deleteMany({ where: { courseId, ...(ids.length ? { id: { notIn: ids } } : {}) } });
      // two-phase sort keys: the unique (courseId, sortOrder) never collides while rows move
      for (let i = 0; i < input.length; i++) {
        const item = input[i]!;
        const data = {
          title: item.title,
          kind: item.kind ?? "VIDEO",
          durationSec: item.durationSec ?? 0,
          externalUrl: item.externalUrl ?? null,
          spotItemId: item.spotItemId ?? null,
          isPublished: item.isPublished ?? false,
          sortOrder: 10_000 + i,
        };
        if (item.id) await tx.courseItem.update({ where: { id: item.id }, data });
        else await tx.courseItem.create({ data: { ...data, courseId } });
      }
      await tx.$executeRaw`UPDATE "course_items" SET "sortOrder" = "sortOrder" - 10000 WHERE "courseId" = ${courseId}`;
    });
    this.log(
      AuditAction.CONTENT_ITEMS_REPLACED,
      actor,
      "course",
      courseId,
      { title: course.title, count: input.length },
      req,
    );
    return this.listItems(courseId);
  }

  async deleteItem(id: string, actor: PrincipalUser, req: RequestInfo): Promise<{ deleted: boolean }> {
    const item = await this.prisma.courseItem.findUnique({ where: { id } });
    if (!item) throw notFound("آیتم");
    await this.prisma.courseItem.delete({ where: { id } });
    this.log(
      AuditAction.CONTENT_ITEM_DELETED,
      actor,
      "course_item",
      id,
      { title: item.title, courseId: item.courseId },
      req,
    );
    return { deleted: true };
  }
}
