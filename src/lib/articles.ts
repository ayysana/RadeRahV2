/* ================= رَدِ راه — مجلهٔ مهندسی (مقالات) =================
   ساختار محتوایی بخش مقالات (فهرست‌ها و متن از سرور می‌آیند؛ مقالهٔ جدید
   از پنل مدیریت ساخته می‌شود و seed مرجع مقالات را در apps/api نگه می‌دارد).

   قالب Markdown پشتیبانی‌شده در فیلد body را lib/md.ts توضیح می‌دهد:
   عنوان‌ها (##/###)، پاراگراف، **پررنگ**، [پیوند](نشانی)، نقل‌قول (>)،
   فهرست (- و 1.)، جدول، بلوک کد، بلوک <figure> با زیرنویس،
   نشانه‌گذار \[ابزار تعاملی در نسخهٔ HTML\] برای ویجت و کادرهای ::: فرمول / ::: نکته

   تاریخ و نام نویسنده فقط وقتی در منبع موجود باشد پر می‌شود؛
   مقالات فعلاً بدون تاریخ و نویسنده منتشر شده‌اند و نمایش آن‌ها خالی می‌ماند. */

import { countWords } from "./md";


/* ---------- دسته‌بندی‌ها ---------- */
export const ARTICLE_CATS = [
  "برق خودرو",
  "انتقال قدرت",
  "فناوری خودرو",
  "آموزش مفاهیم مهندسی",
  "هوش مصنوعی",
  "تکنولوژی و نوآوری",
  "آموزش نرم‌افزارهای تخصصی",
  "مطالب علمی و دانشگاهی",
] as const;
export type ArticleCat = (typeof ARTICLE_CATS)[number];

/* ---------- ویجت‌های تعاملی مقاله‌ها ---------- */
export type WidgetKind = "voltdrop" | "rpm" | "torque" | "heater";
export type SchematicKind = "cells";

export interface Article {
  id: string;
  title: string;
  intro: string; /* لید / چکیدهٔ تحریریه‌ای */
  body: string; /* متن Markdown */
  category: ArticleCat;
  kicker?: [string, string, string]; /* سربرگ مجله: مجلهٔ مهندسی / خودرو / برق خودرو */
  cover?: string; /* جلد بزرگ (۱۶۰۰px) */
  coverSmall?: string; /* جلد سبک (۸۰۰px) */
  coverAlt?: string;
  coverCaption?: string; /* زیرنویس جلد شامل اعتبار تصویرسازی */
  author?: string; /* فقط اگر در منبع موجود باشد */
  authorRole?: string;
  date?: number; /* فقط تاریخ واقعی انتشار/به‌روزرسانی */
  tags?: string[];
  widget?: WidgetKind; /* ویجتِ نشانهٔ \[ابزار تعاملی...\] */
  schematic?: SchematicKind; /* شماتیکِ نشانهٔ \[شماتیک ...\] */
  relatedId?: string; /* مقالهٔ مرتبط پیشنهادی */
  order?: number; /* ترتیب نمایش در فهرست (کوچک‌تر = بالاتر) */
  /** زمان تقریبی مطالعه از سرور (ستون محاسبه‌شده) — پیش از این از متنِ خالی فهرست صفر می‌شد */
  readingMinutes?: number;
  /** وضعیت انتشار (پنل مدیریت: DRAFT/PUBLISHED/ARCHIVED) */
  status?: "DRAFT" | "PUBLISHED" | "ARCHIVED";
}

/* ---------- ابزارهای کمکی ---------- */
/* زمان تقریبی مطالعه (دقیقه): ستون محاسبه‌شدهٔ سرور، وگرنه از متن کامل */
export const readingTime = (a: Article): number =>
  a.readingMinutes && a.readingMinutes > 0 ? a.readingMinutes : Math.max(1, Math.round(countWords(a.body) / 180));

/* ترتیب نمایش: مقالات مرجع با order، سپس مقالات مدیریت با تاریخ */
export const sortArticles = (list: Article[]): Article[] =>
  [...list].sort(
    (a, b) =>
      (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) ||
      (b.date ?? 0) - (a.date ?? 0),
  );
