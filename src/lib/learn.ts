/* ================= رَدِ راه — فایل‌های آموزشی =================
   ساختار فایل‌های مرکز یادگیری رَدِ راه؛ برای افزودن فایل واقعی،
   عنصر جدید را به آرایهٔ FILES اضافه کنید (یا از پنل مدیریت).
   مقالات و مجلهٔ مهندسی در lib/articles.ts تعریف شده‌اند.
   هیچ فایل یا محتوای ساختگی در این بخش قرار نمی‌گیرد. */

/* ---------- فایل‌های آموزشی ---------- */
export const FILE_CATS = [
  "مهندسی کامپیوتر",
  "مهندسی برق",
  "مهندسی مکانیک",
  "خودرو",
  "ریاضی و دروس پایه",
  "نرم‌افزارهای تخصصی",
] as const;
export type FileCat = (typeof FILE_CATS)[number];

export const FILE_FORMATS = ["PDF", "Word", "PowerPoint", "Excel", "ZIP", "ویدئو", "لینک"] as const;
export type FileFormat = (typeof FILE_FORMATS)[number];

export interface EduFile {
  id: string;
  title: string;
  desc: string;
  category: FileCat;
  format: FileFormat;
  size?: string; /* مثل «۲.۴ مگابایت» — در صورت موجود بودن */
  url: string; /* لینک دانلود فایل */
  createdAt: number;
}

/* فایل‌های واقعی پس از آماده‌سازی اینجا اضافه می‌شوند؛ فعلاً خالی است */
export const FILES: EduFile[] = [];
