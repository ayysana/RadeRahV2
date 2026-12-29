import { Link } from "react-router-dom";
import { IcRoute, Reveal, SoonBadge } from "../lib/ui";

/* ============================================================
   معرفی رشته‌ها — در حال آماده‌سازی (به‌زودی)
   ساختار بخش حفظ شده و پس از آماده‌سازی محتوا فعال می‌شود.
   ============================================================ */
export default function MajorsComingSoon() {
  return (
    <section className="dotgrid relative flex min-h-[78vh] items-center overflow-hidden px-4 py-28 sm:px-6">
      <div className="pointer-events-none absolute -left-32 top-16 h-96 w-96 rounded-full bg-turq/8 blur-3xl" />
      <div className="pointer-events-none absolute -right-24 bottom-10 h-80 w-80 rounded-full bg-saff/8 blur-3xl" />
      <svg className="pointer-events-none absolute inset-0 h-full w-full opacity-30" aria-hidden="true">
        <path className="dash-anim" d="M-40,340 C240,300 420,160 700,180 C980,200 1180,80 1480,60" stroke="#2CC9BC" strokeWidth="2.5" fill="none" />
        <path className="dash-anim" d="M-40,420 C300,380 560,260 820,260 C1080,260 1240,160 1480,120" stroke="#F2A93B" strokeWidth="2" fill="none" style={{ animationDelay: "-6s" }} />
      </svg>

      <div className="relative mx-auto max-w-2xl text-center">
        <Reveal>
          <span className="relative mx-auto flex h-20 w-20 items-center justify-center rounded-3xl border border-turq/30 bg-turq/10 text-turq">
            <span className="glow-breath absolute -inset-4 rounded-full bg-turq/10 blur-2xl" />
            <IcRoute className="h-10 w-10" />
          </span>
          <div className="mt-6 flex items-center justify-center gap-2.5">
            <p className="text-sm font-bold text-turq">معرفی رشته‌ها</p>
            <SoonBadge />
          </div>
          <h1 className="mt-4 font-display text-4xl leading-tight text-slate-50 sm:text-5xl">
            این بخش در حال <span className="text-saff">آماده‌سازی</span> است
          </h1>
          <p className="mx-auto mt-5 max-w-xl leading-9 text-slate-400">
            بخش معرفی رشته‌های دانشگاهی — با بررسی دقیق هر رشته، بازار کار و مسیر تحصیلی — به‌زودی راه‌اندازی می‌شود.
            تا آن موقع، ساختار کامل رشته‌ها و شاخه‌های تخصصی را از بخش «دوره‌های تخصصی» می‌توانی ببینی.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-4">
            <Link to="/courses" className="btn-saff px-7 py-3 text-base">
              دیدن رشته‌های مهندسی
            </Link>
            <Link to="/learn" className="btn-ghost px-7 py-3 text-base">
              فایل‌ها و مطالب آموزشی
            </Link>
          </div>
          <p className="mt-8 text-xs text-slate-600">
            برای اطلاع از زمان راه‌اندازی این بخش، از <Link to="/contact" className="font-bold text-turq transition hover:text-teal-300">ارتباط با ما</Link> پیام بده.
          </p>
        </Reveal>
      </div>
    </section>
  );
}
