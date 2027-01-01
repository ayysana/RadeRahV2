import { Inject, Injectable } from "@nestjs/common";
import {
  type AutoTopicDto,
  type AutoTopicUpdateInput,
  type AutoTopicUpsertInput,
} from "@raderah/shared";
import { AuditAction, AuditService } from "../audit/index.js";
import { toAutoTopicDto } from "../catalog/catalog.mappers.js";
import { VISIBLE_COURSE } from "../catalog/catalog.service.js";
import { conflict, notFound } from "../common/index.js";
import { PrismaService } from "../prisma/index.js";
import type { AutoTopic } from "../generated/prisma/client.js";
import type { PrincipalUser, RequestInfo } from "../auth/principal.js";

/** the linked course as the public pages show it (only when it is visible to students) */
type CourseRef = NonNullable<AutoTopicDto["course"]>;

/**
 * «دوره‌های تخصصی خودرو»: the automotive course topics of the home page and /auto. Staff manage
 * them from the admin panel; a topic opens a course only when that course is published and live,
 * otherwise the site shows «به‌زودی».
 */
@Injectable()
export class AutoTopicsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** only live (published, active parents) courses are resolved; anything else stays «به‌زودی» */
  private async visibleCourseRefs(courseIds: string[]): Promise<Map<string, CourseRef>> {
    if (!courseIds.length) return new Map();
    const rows = await this.prisma.course.findMany({
      where: { ...VISIBLE_COURSE, id: { in: courseIds } },
      select: { id: true, title: true, majorId: true, categoryId: true, link: true },
    });
    return new Map(
      rows.map((c) => [
        c.id,
        { id: c.id, title: c.title, majorId: c.majorId, catId: c.categoryId.split(".")[1] ?? c.categoryId, hasLink: !!c.link },
      ]),
    );
  }

  private async withCourses(topics: AutoTopic[]): Promise<AutoTopicDto[]> {
    const courses = await this.visibleCourseRefs(topics.flatMap((t) => (t.courseId ? [t.courseId] : [])));
    return topics.map((t) => toAutoTopicDto(t, (t.courseId && courses.get(t.courseId)) || null));
  }

  /** public list: active topics in order; `course` is null for topics still «به‌زودی» */
  async listActive(): Promise<AutoTopicDto[]> {
    return this.withCourses(await this.prisma.autoTopic.findMany({ where: { isActive: true }, orderBy: { sortOrder: "asc" } }));
  }

  /** staff list: every topic (the admin panel shows inactive ones too) */
  async listAll(): Promise<AutoTopicDto[]> {
    return this.withCourses(await this.prisma.autoTopic.findMany({ orderBy: { sortOrder: "asc" } }));
  }

  private async assertCourse(courseId: string | undefined | null): Promise<void> {
    if (!courseId) return;
    if (!(await this.prisma.course.findUnique({ where: { id: courseId }, select: { id: true } }))) throw notFound("دوره");
  }

  private log(action: string, actor: PrincipalUser, id: string, metadata: Record<string, unknown>, req: RequestInfo) {
    this.audit.log({ action, actorId: actor.userId, actorName: actor.fullName, entityType: "auto_topic", entityId: id, metadata, req });
  }

  async create(input: AutoTopicUpsertInput, actor: PrincipalUser, req: RequestInfo): Promise<AutoTopicDto> {
    const { id, courseId, ...rest } = input;
    if (await this.prisma.autoTopic.findUnique({ where: { id } })) throw conflict("حوزه‌ای با این نشانی وجود دارد.");
    await this.assertCourse(courseId);
    const created = await this.prisma.autoTopic.create({
      data: { id, title: rest.title, desc: rest.desc ?? "", sortOrder: rest.sortOrder, isActive: rest.isActive ?? true, courseId: courseId ?? null },
    });
    this.log(AuditAction.CONTENT_AUTO_TOPIC_CREATED, actor, created.id, { title: created.title, courseId: created.courseId }, req);
    return toAutoTopicDto(created, null);
  }

  async update(id: string, patch: AutoTopicUpdateInput, actor: PrincipalUser, req: RequestInfo): Promise<AutoTopicDto> {
    const topic = await this.prisma.autoTopic.findUnique({ where: { id } });
    if (!topic) throw notFound("حوزه");
    const { id: _id, ...rest } = patch; // the id is the immutable primary key
    void _id;
    await this.assertCourse(rest.courseId ?? undefined);
    // an omitted courseId keeps the stored link; null removes it (back to «به‌زودی»); a value links another course
    const updated = await this.prisma.autoTopic.update({ where: { id }, data: rest });
    this.log(
      AuditAction.CONTENT_AUTO_TOPIC_UPDATED,
      actor,
      id,
      { fields: Object.keys(patch), isActive: updated.isActive, courseId: updated.courseId },
      req,
    );
    return toAutoTopicDto(updated, null);
  }

  async delete(id: string, actor: PrincipalUser, req: RequestInfo): Promise<{ deleted: boolean }> {
    const topic = await this.prisma.autoTopic.findUnique({ where: { id } });
    if (!topic) throw notFound("حوزه");
    await this.prisma.autoTopic.delete({ where: { id } });
    this.log(AuditAction.CONTENT_AUTO_TOPIC_DELETED, actor, id, { title: topic.title }, req);
    return { deleted: true };
  }

  /** the whole table for the seed / health checks */
  async count(): Promise<number> {
    return this.prisma.autoTopic.count();
  }
}
