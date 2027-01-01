/* ================= رَدِ راه — ساختار درختی دوره‌های تخصصی =================
   ساختار: رشتهٔ مهندسی (Major) → شاخهٔ تخصصی (Cat) → دوره (SpecialCourse)
   محتوای تأییدشدهٔ این ساختار از فاز ۲ در پایگاه داده زندگی می‌کند (seed مرجع در apps/api) و از
   API خوانده می‌شود؛ این فایل فقط تایپ‌ها، لیست «حوزه‌های خودرو» (ثابتِ تبلیغاتی) و ابزارهای
   مسیریابی را نگه می‌دارد. برای افزودن رشته/شاخه/دوره از پنل مدیریت استفاده کن. */

export type MajorIcon = "chip" | "bolt" | "cog" | "factory" | "building" | "flask" | "layers" | "car";

/* ---------- شاخه‌های تخصصی زیر هر رشته ---------- */
export interface Cat {
  id: string; /* "<majorId>.<slug>" */
  slug: string;
  title: string;
  desc: string;
}

/* ---------- رشتهٔ مهندسی ---------- */
export interface Major {
  id: string;
  title: string;
  en: string;
  icon: MajorIcon;
  desc: string;
  cats: Cat[];
}

/* ---------- دوره‌های تخصصی ----------
   فقط دوره‌های «فعال» در این آرایه قرار می‌گیرند؛ سایر شاخه‌ها به‌صورت «به‌زودی» نمایش داده می‌شوند.
   برای فعال‌سازی ثبت‌نام، لینک کلاس رومیت را در فیلد link قرار دهید. */

export interface SpecialCourse {
  id: string;
  title: string;
  majorId: string;
  catId: string;
  hours: number;
  instructor: string;
  instructorBio: string;
  provider: string;
  certificate: string;
  platform: string;
  /* لینک ورود به کلاس در رومیت — فقط برای کارمند و ثبت‌نام‌شدهٔ فعال از سرور می‌آید؛ در پاسخ‌های عمومی خالی است.
     لینک واقعی را از useClassroom() بگیر، نه از این فیلد */
  link: string;
  /* آیا لینک رومیت برای دوره ثبت شده؟ (بدون افشای خود لینک) — تا ثبت شود، «به‌زودی» نمایش داده می‌شود */
  hasLink: boolean;
  /* تصویرسازی اختصاصی صفحهٔ دوره */
  art?: "electrical" | "propulsion";
  intro: string;
  outcomes: string[];
  audience: string[];
  /* شناسه‌های دوره در اسپات‌پلیر (خالی = بدون ویدئوی میزبان‌شده) */
  spotCourseIds: string[];
  /* دادهٔ زنده از سرور */
  price: number;
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  ratingAvg: number;
  ratingCount: number;
  studentCount: number;
  enrollment: { status: "ACTIVE" | "COMPLETED" | "CANCELLED"; progressPct: number } | null;
}

/* ---------- حوزه‌های تخصصی خودرو (دوره‌های آینده) ----------
   از به‌روزرسانی محتوا (۱۴۰۵/۱۰/۱۰) این حوزه‌ها در پایگاه داده زندگی می‌کنند و از API می‌آیند
   (مدیریت از پنل مدیریت). این فهرست فقط «پشتیبانِ آفلاین» است: وقتی API در دسترس نباشد. */
export interface AutoTopic {
  id: string;
  title: string;
  desc: string;
}

export const AUTO_TOPICS: AutoTopic[] = [
  { id: "design", title: "طراحی خودرو", desc: "فرآیند طراحی بدنه، شکل و استایل خودرو از ایده تا مدل نهایی." },
  { id: "ice", title: "موتورهای احتراق داخلی", desc: "طراحی، تحلیل و بهینه‌سازی موتورهای بنزینی و دیزلی." },
  { id: "hybrid-eng", title: "موتورهای هیبریدی", desc: "معماری پیشران‌های هیبریدی و منطق کارکرد آن‌ها." },
  { id: "ev", title: "خودروهای الکتریکی", desc: "اجزای خودروهای برقی، باتری‌ها و زیرساخت شارژ." },
  { id: "trans", title: "سیستم انتقال قدرت", desc: "گیربکس، دیفرانسیل و انتقال توان از موتور به چرخ." },
  { id: "susp", title: "سیستم‌های تعلیق و فرمان", desc: "ژئومتری شاسی، اجزای تعلیق و سیستم‌های فرمان." },
  { id: "autoelec", title: "الکترونیک خودرو", desc: "کنترلرهای ECU، سنسورها و شبکه‌های الکترونیکی خودرو." },
  { id: "parts", title: "طراحی و تحلیل قطعات خودرو", desc: "طراحی مهندسی قطعات و تحلیل استحکام و عملکرد آن‌ها." },
  { id: "manufact", title: "صنایع خودروسازی", desc: "خطوط تولید، مونتاژ و مدیریت کیفیت در صنعت خودرو." },
];

/* ---------- ابزارهای کمکی (روی دادهٔ بارگذاری‌شده از سرور) ---------- */
export const getMajorFrom = (majors: Major[], id: string | undefined): Major | undefined =>
  majors.find((m) => m.id === id);

export const getCatFrom = (major: Major | undefined, catId: string | undefined): Cat | undefined =>
  major?.cats.find((c) => c.slug === catId);

export const coursesOfMajorFrom = (courses: SpecialCourse[], majorId: string): SpecialCourse[] =>
  courses.filter((c) => c.majorId === majorId);

export const coursesOfCatFrom = (courses: SpecialCourse[], majorId: string, catId: string): SpecialCourse[] =>
  courses.filter((c) => c.majorId === majorId && c.catId === catId);

export const totalCatsOf = (majors: Major[]): number => majors.reduce((s, m) => s + m.cats.length, 0);

/* نشانی صفحهٔ دوره در ساختار درختی */
export const coursePath = (c: Pick<SpecialCourse, "majorId" | "catId" | "id">): string =>
  `/courses/${c.majorId}/${c.catId}/${c.id}`;
