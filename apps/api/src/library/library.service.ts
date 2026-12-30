import { Inject, Injectable } from "@nestjs/common";
import {
  ApiErrorCode,
  type ArticleDto,
  type ArticleQuery,
  type ArticleUpdateInput,
  type ArticleUpsertInput,
  type FileCreateExternalInput,
  type FileDto,
  type FileQuery,
  type FileUpdateInput,
  type FileUploadQuery,
  type PageMeta,
} from "@raderah/shared";
import { createHash } from "node:crypto";
import { AuditAction, AuditService } from "../audit/index.js";
import { ApiError, conflict, forbidden, notFound, pageMeta, skipTake } from "../common/index.js";
import { AppConfigService } from "../config/index.js";
import { PrismaService } from "../prisma/index.js";
import { StorageService } from "../storage/index.js";
import type { Article, Prisma, StoredFile } from "../generated/prisma/client.js";
import type { PrincipalUser, RequestInfo } from "../auth/principal.js";

/** extension → (mime, display format); nothing else is accepted for uploads */
const BY_EXT: Record<string, [mime: string, format: string]> = {
  pdf: ["application/pdf", "PDF"],
  zip: ["application/zip", "ZIP"],
  doc: ["application/msword", "DOC"],
  docx: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "DOCX"],
  ppt: ["application/vnd.ms-powerpoint", "PPT"],
  pptx: ["application/vnd.openxmlformats-officedocument.presentationml.presentation", "PPTX"],
  xls: ["application/vnd.ms-excel", "XLS"],
  xlsx: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "XLSX"],
  png: ["image/png", "PNG"],
  jpg: ["image/jpeg", "JPG"],
  jpeg: ["image/jpeg", "JPG"],
  webp: ["image/webp", "WebP"],
  mp3: ["audio/mpeg", "MP3"],
  mp4: ["video/mp4", "MP4"],
};

export type DownloadTarget =
  | { kind: "redirect"; url: string }
  | { kind: "stream"; body: Uint8Array; contentType: string; fileName: string };

const toFileDto = (f: StoredFile): FileDto => ({
  id: f.id,
  title: f.title,
  description: f.description,
  category: f.category,
  format: f.format,
  sizeBytes: f.sizeBytes,
  mimeType: f.mimeType,
  visibility: f.visibility,
  courseId: f.courseId,
  downloadCount: f.downloadCount,
  external: !!f.externalUrl,
  createdAt: f.createdAt.toISOString(),
});

/** Persian words per minute used by the approved magazine for the reading-time estimate */
const WORDS_PER_MINUTE = 180;
export const readingMinutesOf = (text: string): number =>
  Math.max(1, Math.round(text.split(/\s+/).filter(Boolean).length / WORDS_PER_MINUTE));
export const wordCountOf = (text: string): number => text.split(/\s+/).filter(Boolean).length;

/** a row as the list selects it (body optional: lists never transfer the up-to-200 KB body) */
type ArticleRow = Omit<Article, "body"> & { body?: string | null };

const toArticleDto = (a: ArticleRow, withBody = true): ArticleDto => ({
  id: a.id,
  title: a.title,
  intro: a.intro,
  body: withBody ? (a.body ?? "") : "",
  category: a.category,
  kicker: a.kicker,
  cover: a.cover,
  coverSmall: a.coverSmall,
  coverAlt: a.coverAlt,
  coverCaption: a.coverCaption,
  author: a.author,
  authorRole: a.authorRole,
  publishedAt: a.publishedAt?.toISOString() ?? null,
  tags: a.tags,
  widget: a.widget,
  schematic: a.schematic,
  relatedId: a.relatedId,
  sortOrder: a.sortOrder,
  status: a.status,
  viewCount: a.viewCount,
  // computed once at write time and stored: the list used to load every full body just for this
  readingMinutes: a.readingMinutes,
  wordCount: a.wordCount,
});

/**
 * Learning files and magazine articles. Files live either in object storage (uploaded through the
 * API) or behind an external link; downloads of restricted files need an active enrolment.
 */
@Injectable()
export class LibraryService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    @Inject(AppConfigService) private readonly config: Pick<AppConfigService, "env">,
    private readonly audit: AuditService,
  ) {}

  private log(action: string, actor: PrincipalUser, entityType: string, entityId: string, metadata: Record<string, unknown>, req: RequestInfo) {
    this.audit.log({ action, actorId: actor.userId, actorName: actor.fullName, entityType, entityId, metadata, req });
  }

  // ---------- files ----------
  async listFiles(query: FileQuery): Promise<{ items: FileDto[]; meta: PageMeta }> {
    const where: Prisma.StoredFileWhereInput = {};
    if (query.category) where.category = query.category;
    if (query.q) where.title = { contains: query.q.trim(), mode: "insensitive" };
    const { skip, take } = skipTake(query.page, query.pageSize);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.storedFile.count({ where }),
      this.prisma.storedFile.findMany({ where, skip, take, orderBy: [{ createdAt: "desc" }, { id: "asc" }] }),
    ]);
    return { items: rows.map(toFileDto), meta: pageMeta(total, query.page, query.pageSize) };
  }

  async upload(query: FileUploadQuery, body: Uint8Array, actor: PrincipalUser, req: RequestInfo): Promise<FileDto> {
    if (!body.length) throw new ApiError(ApiErrorCode.VALIDATION_FAILED, "فایلی ارسال نشد.", {});
    if (query.visibility === "RESTRICTED" && !query.courseId) {
      throw new ApiError(ApiErrorCode.VALIDATION_FAILED, "فایل محدود باید به یک دوره وصل باشد.", {
        details: { courseId: "دوره را انتخاب کن" },
      });
    }
    const ext = query.fileName.split(".").pop()!.toLowerCase();
    const known = BY_EXT[ext];
    if (!known) {
      throw new ApiError(ApiErrorCode.UNSUPPORTED_MEDIA_TYPE, "این قالب فایل پشتیبانی نمی‌شود (PDF، ZIP، Word، PowerPoint، Excel، تصویر، MP3 یا MP4).", {
        details: { fileName: "قالب پشتیبانی‌نشده" },
      });
    }
    const [mimeType, format] = known;
    const sha256 = createHash("sha256").update(body).digest("hex");
    const key = StorageService.keyFor(sha256, ext);
    await this.storage.put(key, body, mimeType);
    const file = await this.prisma.storedFile
      .create({
        data: {
          title: query.title,
          description: query.description ?? "",
          category: query.category,
          format,
          fileName: query.fileName,
          mimeType,
          sizeBytes: body.length,
          sha256,
          storageKey: key,
          visibility: query.visibility ?? "PUBLIC",
          courseId: query.visibility === "RESTRICTED" ? query.courseId : null,
          createdBy: actor.userId,
        },
      })
      .catch(async (e: unknown) => {
        // the object may be shared with an existing row (same content) — remove it only if nobody uses it
        if ((await this.prisma.storedFile.count({ where: { storageKey: key } })) === 0) await this.storage.delete(key).catch(() => undefined);
        throw e;
      });
    this.log(AuditAction.FILE_CREATED, actor, "file", file.id, { sizeBytes: body.length, mimeType, visibility: file.visibility }, req);
    return toFileDto(file);
  }

  async createExternal(input: FileCreateExternalInput, actor: PrincipalUser, req: RequestInfo): Promise<FileDto> {
    if (input.visibility === "RESTRICTED" && !input.courseId) {
      throw new ApiError(ApiErrorCode.VALIDATION_FAILED, "فایل محدود باید به یک دوره وصل باشد.", {
        details: { courseId: "دوره را انتخاب کن" },
      });
    }
    const file = await this.prisma.storedFile.create({
      data: {
        title: input.title,
        description: input.description ?? "",
        category: input.category,
        format: input.format,
        fileName: input.externalUrl.split("/").pop()?.slice(0, 255) ?? "download",
        mimeType: input.mimeType ?? "application/octet-stream",
        sizeBytes: input.sizeBytes ?? 0,
        externalUrl: input.externalUrl,
        visibility: input.visibility ?? "PUBLIC",
        courseId: input.visibility === "RESTRICTED" ? input.courseId : null,
        createdBy: actor.userId,
      },
    });
    this.log(AuditAction.FILE_CREATED, actor, "file", file.id, { external: true, visibility: file.visibility }, req);
    return toFileDto(file);
  }

  async updateFile(id: string, patch: FileUpdateInput, actor: PrincipalUser, req: RequestInfo): Promise<FileDto> {
    const file = await this.prisma.storedFile.findUnique({ where: { id } });
    if (!file) throw notFound("فایل");
    const visibility = patch.visibility ?? file.visibility;
    const courseId = visibility === "RESTRICTED" ? (patch.courseId ?? file.courseId) : null;
    if (visibility === "RESTRICTED" && !courseId) {
      throw new ApiError(ApiErrorCode.VALIDATION_FAILED, "فایل محدود باید به یک دوره وصل باشد.", {
        details: { courseId: "دوره را انتخاب کن" },
      });
    }
    const { courseId: _c, ...rest } = patch;
    void _c;
    // an uploaded file's type/size/format describe the stored bytes and are not editable (nor is its URL)
    if (file.storageKey) {
      delete rest.mimeType;
      delete rest.sizeBytes;
      delete rest.format;
      delete rest.externalUrl;
    }
    const updated = await this.prisma.storedFile.update({
      where: { id },
      data: { ...rest, visibility, courseId },
    });
    this.log(AuditAction.FILE_UPDATED, actor, "file", id, { fields: Object.keys(patch) }, req);
    return toFileDto(updated);
  }

  async deleteFile(id: string, actor: PrincipalUser, req: RequestInfo): Promise<{ deleted: boolean }> {
    const file = await this.prisma.storedFile.findUnique({ where: { id } });
    if (!file) throw notFound("فایل");
    await this.prisma.storedFile.delete({ where: { id } });
    // keys are content-addressed: identical uploads share one object, which goes only when the last row goes
    if (file.storageKey && (await this.prisma.storedFile.count({ where: { storageKey: file.storageKey } })) === 0) {
      await this.storage.delete(file.storageKey).catch(() => undefined);
    }
    this.log(AuditAction.FILE_DELETED, actor, "file", id, { title: file.title }, req);
    return { deleted: true };
  }

  /** Staff detail: the public DTO plus the external link (never exposed publicly). */
  async fileDetail(id: string): Promise<FileDto & { externalUrl: string | null }> {
    const file = await this.prisma.storedFile.findUnique({ where: { id } });
    if (!file) throw notFound("فایل");
    return { ...toFileDto(file), externalUrl: file.externalUrl };
  }

  /** Resolves a download: restricted files need an active enrolment of the signed-in student. */
  async download(id: string, user: PrincipalUser | null): Promise<DownloadTarget> {
    const file = await this.prisma.storedFile.findUnique({ where: { id } });
    if (!file) throw notFound("فایل");
    if (file.visibility === "RESTRICTED") {
      if (!user || user.role !== "STUDENT") throw forbidden("برای دانلود این فایل اول وارد حساب دانش‌آموزی شو.");
      const enrolled = await this.prisma.enrollment.findFirst({
        where: { userId: user.userId, courseId: file.courseId ?? "", status: { in: ["ACTIVE", "COMPLETED"] } },
        select: { id: true },
      });
      if (!enrolled) throw forbidden("این فایل مخصوص ثبت‌نام‌شدگان دوره است.");
    }
    await this.prisma.storedFile.update({ where: { id }, data: { downloadCount: { increment: 1 } } });
    if (file.externalUrl) return { kind: "redirect", url: file.externalUrl };
    if (!file.storageKey) throw notFound("فایل");
    const signed = await this.storage.downloadUrl(file.storageKey, file.fileName, this.config.env.DOWNLOAD_LINK_SECONDS);
    if (signed) return { kind: "redirect", url: signed };
    const stored = await this.storage.get(file.storageKey);
    if (!stored) throw notFound("فایل");
    return { kind: "stream", body: stored.body, contentType: file.mimeType, fileName: file.fileName };
  }

  // ---------- articles ----------
  /** the list never transfers the body (up to 200 KB per article): stats are stored columns */
  private static readonly ARTICLE_LIST_SELECT = {
    id: true,
    title: true,
    intro: true,
    category: true,
    kicker: true,
    cover: true,
    coverSmall: true,
    coverAlt: true,
    coverCaption: true,
    author: true,
    authorRole: true,
    publishedAt: true,
    tags: true,
    widget: true,
    schematic: true,
    relatedId: true,
    sortOrder: true,
    status: true,
    viewCount: true,
    readingMinutes: true,
    wordCount: true,
    createdAt: true,
    updatedAt: true,
    createdBy: true,
  } as const;

  async listArticles(query: ArticleQuery, includeUnpublished = false): Promise<{ items: ArticleDto[]; meta: PageMeta }> {
    const where: Prisma.ArticleWhereInput = {};
    if (!includeUnpublished) where.status = "PUBLISHED";
    else if (query.status) where.status = query.status;
    if (query.category) where.category = query.category;
    if (query.q) where.title = { contains: query.q.trim(), mode: "insensitive" };
    const { skip, take } = skipTake(query.page, query.pageSize);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.article.count({ where }),
      this.prisma.article.findMany({
        where,
        skip,
        take,
        orderBy: [{ sortOrder: "asc" }, { publishedAt: { sort: "desc", nulls: "last" } }, { id: "asc" }],
        select: LibraryService.ARTICLE_LIST_SELECT,
      }),
    ]);
    return { items: rows.map((a) => toArticleDto(a, false)), meta: pageMeta(total, query.page, query.pageSize) };
  }

  async article(id: string, includeUnpublished: boolean): Promise<ArticleDto | null> {
    const row = await this.prisma.article.findUnique({ where: { id } });
    if (!row || (row.status !== "PUBLISHED" && !includeUnpublished)) return null;
    return toArticleDto(row);
  }

  /** public read: only a published article is returned and counted */
  async viewArticle(id: string): Promise<ArticleDto | null> {
    const existing = await this.prisma.article.findUnique({ where: { id }, select: { status: true } });
    if (!existing || existing.status !== "PUBLISHED") return null;
    const row = await this.prisma.article.update({ where: { id }, data: { viewCount: { increment: 1 } } });
    return toArticleDto(row);
  }

  private async writeArticle(input: ArticleUpsertInput, actor: PrincipalUser, req: RequestInfo, id?: string) {
    const { id: _id, ...data } = input;
    void _id;
    if (input.relatedId && !(await this.prisma.article.findUnique({ where: { id: input.relatedId } }))) {
      throw new ApiError(ApiErrorCode.VALIDATION_FAILED, "مقالهٔ مرتبط پیدا نشد.", { details: { relatedId: "مقالهٔ مرتبط پیدا نشد" } });
    }
    const status = input.status ?? "DRAFT";
    const publishedAt = status === "PUBLISHED" ? new Date() : undefined;
    // reading stats travel with the body (a PATCH without one keeps the stored numbers)
    const stats =
      input.body === undefined
        ? {}
        : { readingMinutes: readingMinutesOf(input.body), wordCount: wordCountOf(input.body) };
    if (id) {
      const existing = await this.prisma.article.findUnique({ where: { id } });
      if (!existing) throw notFound("مقاله");
      const row = await this.prisma.article.update({
        where: { id },
        data: { ...data, ...stats, publishedAt: existing.publishedAt ?? publishedAt ?? null },
      });
      this.log(AuditAction.ARTICLE_UPDATED, actor, "article", id, { fields: Object.keys(data), status: row.status }, req);
      return toArticleDto(row);
    }
    const created = await this.prisma.article
      .create({ data: { ...data, ...stats, id: input.id, status, publishedAt, createdBy: actor.userId } })
      .catch((e: unknown) => {
        if (typeof e === "object" && e && "code" in e && (e as { code?: string }).code === "P2002") throw conflict("مقاله‌ای با این نشانی وجود دارد.");
        throw e;
      });
    this.log(AuditAction.ARTICLE_CREATED, actor, "article", created.id, { status: created.status, category: created.category }, req);
    return toArticleDto(created);
  }

  createArticle(input: ArticleUpsertInput, actor: PrincipalUser, req: RequestInfo) {
    return this.writeArticle(input, actor, req);
  }

  updateArticle(id: string, patch: ArticleUpdateInput, actor: PrincipalUser, req: RequestInfo) {
    return this.writeArticle(patch as ArticleUpsertInput, actor, req, id);
  }

  async deleteArticle(id: string, actor: PrincipalUser, req: RequestInfo): Promise<{ deleted: boolean }> {
    const row = await this.prisma.article.findUnique({ where: { id } });
    if (!row) throw notFound("مقاله");
    // another article may link to this one ("related article"): remove that link first
    const refs = await this.prisma.article.count({ where: { relatedId: id, NOT: { id } } });
    if (refs > 0) throw conflict("این مقاله به‌عنوان «مقالهٔ مرتبط» در مقاله‌های دیگر استفاده شده است؛ اول آن پیوندها را بردار.", { referencedBy: refs });
    await this.prisma.article.delete({ where: { id } });
    this.log(AuditAction.ARTICLE_DELETED, actor, "article", id, { title: row.title }, req);
    return { deleted: true };
  }

  async countArticles(): Promise<number> {
    return this.prisma.article.count({ where: { status: "PUBLISHED" } });
  }
}
