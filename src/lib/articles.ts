/* ================= رَدِ راه — مجلهٔ مهندسی (مقالات) =================
   ساختار محتوایی بخش مقالات. برای افزودن مقالهٔ جدید:
   ۱) فایل Markdown متن را در src/content/articles/<id>.md بگذارید؛
   ۲) تصاویر را در public/articles/<id>/ قرار دهید و در Markdown با مسیر مطلق
      (مثل /articles/<id>/cover-1600.webp) ارجاع دهید؛
   ۳) یک عنصر با فرمت زیر به آرایهٔ ARTICLES اضافه کنید (یا از پنل مدیریت مقاله بسازید).

   قالب Markdown پشتیبانی‌شده در فیلد body را lib/md.ts توضیح می‌دهد:
   عنوان‌ها (##/###)، پاراگراف، **پررنگ**، [پیوند](نشانی)، نقل‌قول (>)،
   فهرست (- و 1.)، جدول، بلوک کد، بلوک <figure> با زیرنویس،
   نشانه‌گذار \[ابزار تعاملی در نسخهٔ HTML\] برای ویجت و کادرهای ::: فرمول / ::: نکته

   تاریخ و نام نویسنده فقط وقتی در منبع موجود باشد پر می‌شود؛
   مقالات فعلاً بدون تاریخ و نویسنده منتشر شده‌اند و نمایش آن‌ها خالی می‌ماند. */

import { countWords } from "./md";

import bodyStarter from "../content/articles/dashboard-lights-on-no-crank.md?raw";
import bodyClutch from "../content/articles/high-rpm-low-acceleration.md?raw";
import bodyTorque from "../content/articles/torque-vs-horsepower.md?raw";
import body12v from "../content/articles/why-cars-use-12-volts.md?raw";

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
}

export const ARTICLES: Article[] = [
  {
    id: "dashboard-lights-on-no-crank",
    title: "چرا برق پشت آمپر می‌آید ولی ماشین استارت نمی‌خورد؟",
    intro:
      "چند تق پیاپی، یک تق کوتاه یا سکوت کامل؟ هرکدام مسیر بررسی را عوض می‌کند، اما هیچ‌کدام به‌تنهایی حکم تعویض باتری نیست.",
    kicker: ["مجلهٔ مهندسی", "خودرو", "برق خودرو"],
    cover: "/articles/dashboard-lights-on-no-crank/starter-1600.webp",
    coverSmall: "/articles/dashboard-lights-on-no-crank/starter-800.webp",
    coverAlt: "چراغ قرمز باتری روی صفحه‌آمپر، با موتور خاموش",
    coverCaption:
      "در بسیاری از خودروها روشن بودن چراغ باتری با سوئیچ باز و موتور خاموش طبیعی است. این چراغ میزان شارژ باتری را نشان نمی‌دهد. · تصویرسازی رَدِ راه",
    category: "برق خودرو",
    tags: ["خودرو", "باتری", "استارت", "عیب‌یابی"],
    widget: "voltdrop",
    relatedId: "why-cars-use-12-volts",
    order: 1,
    body: bodyStarter,
  },
  {
    id: "high-rpm-low-acceleration",
    title: "چرا دور موتور بالا می‌رود ولی ماشین شتاب نمی‌گیرد؟",
    intro:
      "اگر در یک دنده بمانید و دور موتور یک‌ونیم برابر شود، سرعت خودرو چقدر باید تغییر کند؟ دو عقربهٔ روی داشبورد سرنخی برای تشخیص لغزش کلاچ دارند.",
    kicker: ["مجلهٔ مهندسی", "خودرو", "انتقال قدرت"],
    cover: "/articles/high-rpm-low-acceleration/clutch-1600.webp",
    coverSmall: "/articles/high-rpm-low-acceleration/clutch-800.webp",
    coverAlt: "دورسنج روی ۳۰۰۰ دور بر دقیقه و سرعت‌سنج روی ۶۰ کیلومتر بر ساعت",
    coverCaption:
      "از یک لحظه روی صفحه‌آمپر نمی‌شود لغزش کلاچ را تشخیص داد. باید بدانیم چند ثانیه قبل، در همین دنده، عقربه‌ها کجا بودند. · تصویرسازی رَدِ راه",
    category: "انتقال قدرت",
    tags: ["خودرو", "کلاچ", "گیربکس", "انتقال قدرت"],
    widget: "rpm",
    relatedId: "torque-vs-horsepower",
    order: 2,
    body: bodyClutch,
  },
  {
    id: "torque-vs-horsepower",
    title: "تفاوت گشتاور و اسب بخار؛ چرا معکوس کشیدن می‌تواند شتاب را بیشتر کند؟",
    intro:
      "بله. دندهٔ سه می‌تواند گشتاور موتور را با نسبت بزرگ‌تری به چرخ‌ها برساند. اگر این افزایش از افت گشتاور موتور بیشتر باشد، در همان سرعت، چرخ‌ها نیروی بیشتری به جاده وارد می‌کنند. البته به شرطی که تایرها چسبندگی کافی داشته باشند.",
    kicker: ["مجلهٔ مهندسی", "خودرو", "انتقال قدرت"],
    cover: "/articles/torque-vs-horsepower/torque-1600.webp",
    coverSmall: "/articles/torque-vs-horsepower/torque-800.webp",
    coverAlt: "دورسنج در دندهٔ چهار روی ۲۴۰۰ و در دندهٔ سه روی ۳۶۰۰ دور در دقیقه",
    coverCaption:
      "در هر دو تصویر، سرعت خودرو حدود ۷۰ کیلومتر بر ساعت است. نسبت دنده تغییر کرده، نه سرعت جاده. · تصویرسازی رَدِ راه",
    category: "انتقال قدرت",
    tags: ["خودرو", "گشتاور", "اسب بخار", "انتقال قدرت"],
    widget: "torque",
    relatedId: "high-rpm-low-acceleration",
    order: 3,
    body: bodyTorque,
  },
  {
    id: "why-cars-use-12-volts",
    title: "چرا برق خودرو ۱۲ ولت است، نه ۲۲۰ ولت؟",
    intro:
      "۱۲ ولت از کنار هم گذاشتن شش سلول سرب‌اسیدی به دست می‌آید. خودروسازان با گذار از ۶ به ۱۲ ولت توانستند برای همان توان، جریان را نصف کنند. ولتاژ بالاتر باز هم جریان را کم می‌کند، اما توزیع برق ۲۲۰ ولتی در سراسر خودرو به حفاظت و عایق‌کاری بیشتری نیاز دارد.",
    kicker: ["مجلهٔ مهندسی", "خودرو", "برق خودرو"],
    cover: "/articles/why-cars-use-12-volts/12v-1600.webp",
    coverSmall: "/articles/why-cars-use-12-volts/12v-800.webp",
    coverAlt: "نمای نمادین باتری ۱۲ ولتی با شش خانه",
    coverCaption:
      "شش خانه نماد شش سلول سری هستند؛ اجزای داخلی باتری از بیرون دیده نمی‌شوند. · تصویرسازی رَدِ راه",
    category: "برق خودرو",
    tags: ["خودرو", "برق خودرو", "ولتاژ", "باتری"],
    widget: "heater",
    schematic: "cells",
    relatedId: "dashboard-lights-on-no-crank",
    order: 4,
    body: body12v,
  },
];

/* ---------- ابزارهای کمکی ---------- */
/* زمان تقریبی مطالعه (دقیقه) بر پایهٔ شمار واژه‌های متن */
export const readingTime = (a: Article): number =>
  Math.max(1, Math.round(countWords(a.body) / 180));

/* ترتیب نمایش: مقالات مرجع با order، سپس مقالات مدیریت با تاریخ */
export const sortArticles = (list: Article[]): Article[] =>
  [...list].sort(
    (a, b) =>
      (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) ||
      (b.date ?? 0) - (a.date ?? 0),
  );
