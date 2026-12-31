/**
 * Maps the API's library DTOs to the approved frontend types (files & magazine articles).
 * Lists come from the server; bodies are fetched per article on the detail page.
 */
import type { ArticleDto, ArticleUpsertInput, FileCreateExternalInput, FileDto, FileUploadQuery, FileVisibility } from "@raderah/shared";
import type { Article, ArticleCat } from "./articles";
import type { EduFile, FileCat, FileFormat } from "./learn";
import { apiPath } from "@raderah/shared";
import { fa, num } from "./data";

/** the admin needs the download rule too (the public pages ignore it) */
export const toEduFile = (f: FileDto): EduFile & { visibility: FileVisibility; courseId?: string } => ({
  id: f.id,
  visibility: f.visibility,
  courseId: f.courseId ?? undefined,
  title: f.title,
  desc: f.description,
  category: f.category as FileCat,
  format: f.format as FileFormat,
  size: fileSizeLabel(f.sizeBytes),
  /* every download goes through the API: stored files stream, external links 302 there and
   * restricted files check the enrolment — never a raw storage or external URL in the browser */
  url: apiPath(`files/${f.id}/download`),
  createdAt: Date.parse(f.createdAt),
});

/** kicker is stored joined ("مجلهٔ مهندسی / خودرو / برق خودرو") and shown as a 3-part header */
const splitKicker = (k: string): [string, string, string] => {
  const parts = k.split("/").map((x) => x.trim());
  return [parts[0] ?? "", parts[1] ?? "", parts[2] ?? ""];
};

export const toArticle = (a: ArticleDto): Article => ({
  id: a.id,
  title: a.title,
  intro: a.intro,
  body: a.body,
  status: a.status,
  readingMinutes: a.readingMinutes,
  category: a.category as ArticleCat,
  kicker: a.kicker ? splitKicker(a.kicker) : undefined,
  cover: a.cover ?? undefined,
  coverSmall: a.coverSmall ?? undefined,
  coverAlt: a.coverAlt ?? undefined,
  coverCaption: a.coverCaption ?? undefined,
  author: a.author ?? undefined,
  authorRole: a.authorRole ?? undefined,
  date: a.publishedAt ? Date.parse(a.publishedAt) : undefined,
  tags: a.tags.length ? a.tags : undefined,
  widget: (a.widget ?? undefined) as Article["widget"],
  schematic: (a.schematic ?? undefined) as Article["schematic"],
  relatedId: a.relatedId ?? undefined,
  order: a.sortOrder,
});

export const articleInputFor = (a: Article, extra: Partial<ArticleUpsertInput> = {}): ArticleUpsertInput => ({
  id: a.id,
  title: a.title,
  intro: a.intro,
  body: a.body,
  category: a.category,
  kicker: a.kicker?.join(" / "),
  cover: a.cover,
  coverSmall: a.coverSmall,
  coverAlt: a.coverAlt,
  coverCaption: a.coverCaption,
  author: a.author,
  authorRole: a.authorRole,
  tags: a.tags ?? [],
  widget: a.widget,
  schematic: a.schematic,
  relatedId: a.relatedId,
  sortOrder: a.order ?? 0,
  // the article's own status travels with the edit — an untouched draft used to be published
  // by the very act of saving it from the admin panel
  status: a.status ?? "DRAFT",
  ...extra,
});

export const externalFileInput = (f: EduFile, visibility?: FileCreateExternalInput["visibility"], courseId?: string): FileCreateExternalInput => ({
  title: f.title,
  description: f.desc,
  category: f.category,
  format: f.format,
  externalUrl: f.url,
  visibility,
  courseId,
});

export const uploadQuery = (f: EduFile, fileName: string, visibility?: FileUploadQuery["visibility"], courseId?: string): FileUploadQuery => ({
  fileName,
  title: f.title,
  description: f.desc,
  category: f.category,
  format: f.format,
  visibility,
  courseId,
});

/** human size with the unit that fits (bytes / KB / MB) — a 250 KB package is not "0 MB" */
export const fileSizeLabel = (bytes: number): string | undefined => {
  if (!bytes || bytes <= 0) return undefined;
  if (bytes < 1024) return `${fa(bytes)} بایت`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${fa(kb.toFixed(1).replace(/\.0$/, ""))} کیلوبایت`;
  const mb = bytes / 1024 / 1024;
  // one decimal below 10 MB (۲٫۵), whole megabytes above
  return `${fa(mb < 10 ? mb.toFixed(1).replace(/\.0$/, "") : Math.round(mb))} مگابایت`;
};
export const sizeLabel = fileSizeLabel;
