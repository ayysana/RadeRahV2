import { Link } from "react-router-dom";
import { coursePath } from "../lib/courses";
import { useAutoTopics } from "../lib/auto";
import { TICKER_MAJORS, fa } from "../lib/data";
import { useStore } from "../lib/store";
import {
  CountUp, IcArrow, IcBolt, IcCap, IcCar, IcClock, IcCog, IcDownload, IcLayers,
  IcNews, IcRoute, IcSpark, MAJOR_ICONS, OpenBadge, Reveal, SectionHead, SoonBadge,
} from "../lib/ui";
import CourseCard from "../components/CourseCard";

/* ---------- پنل دوره‌های فعال (جای تابلوی شمارش معکوس) ---------- */
function FeaturedPanel() {
  const { courses } = useStore();
  return (
    <div className="relative">
      <div className="glow-breath absolute -inset-8 rounded-[2rem] bg-saff/10 blur-3xl" />
      <div className="relative rounded-2xl border border-slate-700/80 bg-ink2/90 p-6 shadow-2xl shadow-black/50 backdrop-blur-sm sm:p-7">
        <div className="mb-5 flex items-center justify-between gap-2">
          <p className="text-sm font-bold text-slate-300">دوره‌های فعال ثبت‌نام</p>
          <OpenBadge />
        </div>
        <div className="space-y-3">
          {courses.map((c) => (
            <Link
              key={c.id}
              to={coursePath(c)}
              className="group flex min-w-0 items-center gap-3.5 rounded-xl border border-slate-800 bg-ink p-4 transition hover:border-saff/40"
            >
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-saff/12 text-saff">
                {c.art === "propulsion" ? <IcCog className="h-5 w-5" /> : <IcBolt className="h-5 w-5" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-black text-slate-100 transition group-hover:text-saff">{c.title}</p>
                <p className="mt-0.5 truncate text-[11px] text-slate-500">
                  {fa(c.hours)} ساعت · {c.instructor} · {c.provider}
                </p>
              </div>
              <IcArrow className="h-4 w-4 shrink-0 text-saff transition group-hover:-translate-x-1" />
            </Link>
          ))}
        </div>
        <div className="mt-5 flex flex-col gap-2.5">
          <Link to="/courses" className="btn-saff justify-center">دیدن ساختار دوره‌های تخصصی</Link>
          <Link to="/learn" className="btn-ghost justify-center">فایل‌ها و مطالب آموزشی</Link>
        </div>
        <p className="mt-4 flex flex-wrap items-center justify-center gap-x-2 text-center text-xs text-slate-500">
          <span className="live-dot inline-block h-2 w-2 rounded-full bg-saff" />
          {/* claims the data actually backs: the live catalog's providers and certificates */}
          {[...new Set(courses.map((c) => c.provider).filter(Boolean))].length > 0
            ? [...new Set(courses.map((c) => c.provider).filter(Boolean))].join(" · ")
            : "دوره‌های تخصصی مهندسی"}
          {[...new Set(courses.map((c) => c.certificate).filter(Boolean))].length > 0 &&
            ` · ${[...new Set(courses.map((c) => c.certificate).filter(Boolean))].join(" · ")}`}
        </p>
      </div>
    </div>
  );
}

/* ---------- صفحهٔ اصلی ---------- */
export default function Home() {
  const { state, courses, majors, totalCats } = useStore();
  /* حوزه‌های خودرو از پایگاه داده (پنل مدیریت)؛ پشتیبان آفلاین در lib/auto.ts */
  const autoTopics = useAutoTopics();
  const stats = [
    { value: majors.length, label: "رشتهٔ مهندسی", suffix: "" },
    { value: totalCats(), label: "شاخهٔ تخصصی", suffix: "+" },
    { value: autoTopics.length, label: "حوزهٔ آموزش خودرو", suffix: "" },
    { value: courses.reduce((s, c) => s + c.hours, 0), label: "ساعت آموزش در دوره‌های فعال", suffix: "" },
  ];

  return (
    <>
      {/* ====== افتتاحیه ====== */}
      <section className="dotgrid relative overflow-hidden pb-20 pt-28 lg:pt-32">
        <svg className="pointer-events-none absolute inset-0 h-full w-full opacity-40" aria-hidden="true">
          <path className="dash-anim" d="M-40,520 C240,470 380,300 640,320 C900,340 1020,180 1300,140" stroke="#2CC9BC" strokeWidth="2.5" fill="none" />
          <path className="dash-anim" d="M-40,640 C300,600 520,470 780,470 C1040,470 1180,340 1480,300" stroke="#F2A93B" strokeWidth="2" fill="none" style={{ animationDelay: "-6s" }} />
        </svg>
        <div className="pointer-events-none absolute -left-32 top-10 h-96 w-96 rounded-full bg-turq/8 blur-3xl" />
        <div className="pointer-events-none absolute -right-24 bottom-0 h-80 w-80 rounded-full bg-saff/8 blur-3xl" />

        <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-4 sm:px-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <div className="min-w-0">
            <Reveal>
              <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-turq/30 bg-turq/8 px-4 py-1.5 text-xs font-bold text-turq">
                <IcSpark className="h-3.5 w-3.5" />
                پلتفرم آموزش تخصصی مهندسی <span className="hidden sm:inline">· ویژهٔ دانش‌آموزان ریاضی و فیزیک</span>
              </p>
            </Reveal>
            <h1 className="font-display text-6xl leading-[1.05] text-slate-50 sm:text-7xl lg:text-8xl">
              <span className="letter-in" style={{ animationDelay: "0.05s" }}>رَدِ</span>{" "}
              <span className="letter-in text-turq" style={{ animationDelay: "0.22s" }}>راه</span>
            </h1>
            <Reveal delay={250}>
              <p className="mt-5 max-w-xl text-lg leading-9 text-slate-300">
                از رشتهٔ <strong className="text-saff">ریاضی و فیزیک</strong> تا مهندسیِ حرفه‌ای؛ نقشهٔ راه یادگیری
                با <strong className="text-turq">دوره‌های تخصصی صنعت‌محور</strong>،
                <strong className="text-slate-100"> فایل‌های آموزشی</strong> و
                <strong className="text-slate-100"> محتوای علمی</strong> برای مسیر مهندسی تو.
              </p>
            </Reveal>
            <Reveal delay={380}>
              <div className="mt-8 flex flex-wrap items-center gap-4">
                <Link to="/courses" className="btn-saff px-7 py-3 text-base">
                  دیدن دوره‌های فعال
                  <IcArrow className="h-5 w-5" />
                </Link>
                <Link to="/learn" className="group flex items-center gap-3 text-sm font-bold text-slate-300 transition hover:text-turq">
                  <span className="flex h-11 w-11 items-center justify-center rounded-full border border-slate-600 transition group-hover:border-turq group-hover:bg-turq/10">
                    <IcDownload className="h-4 w-4" />
                  </span>
                  مرکز یادگیری و مطالب آموزشی
                </Link>
              </div>
            </Reveal>
            <Reveal delay={500}>
              <div className="mt-10 flex flex-wrap gap-x-8 gap-y-3 text-sm text-slate-400">
                <span className="flex items-center gap-2"><IcLayers className="h-4 w-4 text-turq" /> {fa(majors.length)} رشتهٔ مهندسی</span>
                <span className="flex items-center gap-2"><IcRoute className="h-4 w-4 text-saff" /> {fa(totalCats())}+ شاخهٔ تخصصی</span>
                <span className="flex items-center gap-2"><IcCar className="h-4 w-4 text-coral" /> {fa(autoTopics.length)} حوزهٔ آموزش خودرو</span>
              </div>
            </Reveal>
          </div>
          <Reveal delay={200} className="min-w-0">
            <FeaturedPanel />
          </Reveal>
        </div>
      </section>

      {/* ====== نوار متحرک رشته‌ها ====== */}
      <section className="overflow-hidden border-y border-slate-800 bg-ink2/70 py-4" dir="ltr">
        <div className="ticker-track flex w-max items-center gap-8">
          {[...TICKER_MAJORS, ...TICKER_MAJORS].map((m, i) => (
            <span key={i} className="flex items-center gap-8 text-sm font-bold text-slate-400">
              <span dir="rtl" className="whitespace-nowrap transition hover:text-saff">{m}</span>
              <IcSpark className="h-3 w-3 text-turq/60" />
            </span>
          ))}
        </div>
      </section>

      {/* ====== آمار ====== */}
      <section className="relative overflow-hidden border-b border-slate-800 bg-deep/60 py-16">
        <div className="dotgrid absolute inset-0 opacity-50" />
        <div className="relative mx-auto grid max-w-6xl grid-cols-2 gap-8 px-4 sm:px-6 lg:grid-cols-4">
          {stats.map((st, i) => (
            <Reveal key={st.label} delay={i * 100} className="text-center">
              <p className="font-display text-4xl text-saff sm:text-5xl">
                <CountUp to={st.value} suffix={st.suffix} />
              </p>
              <p className="mt-2 text-sm font-bold text-slate-400">{st.label}</p>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ====== دوره‌های فعال ====== */}
      {courses.length > 0 && (
        <section className="py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <SectionHead
                overline="ثبت‌نام فعال"
                title={courses.length > 0 ? `${fa(courses.length)} دورهٔ تخصصی، شروعِ مسیر` : "دوره‌های تخصصی"}
                desc={
                  courses.length > 0
                    ? `دوره‌های ${[...new Set(courses.map((c) => c.hours).filter(Boolean))].map(fa).join(" و ")} ساعته${
                        [...new Set(courses.map((c) => c.provider).filter(Boolean))].length ? ` با ارائهٔ ${[...new Set(courses.map((c) => c.provider).filter(Boolean))].join(" و ")}` : ""
                      } و برگزاری آنلاین.` // counts and names come from the live catalog, not the old hardcoding
                    : "دوره‌های تخصصی با ثبت‌نام فعال از بخش دوره‌ها قابل مشاهده است."
                }
              />
              <Reveal delay={150} className="mb-10">
                <Link to="/courses" className="btn-ghost">
                  ساختار کامل دوره‌ها
                  <IcArrow className="h-4 w-4" />
                </Link>
              </Reveal>
            </div>
            <div className="grid gap-6 md:grid-cols-2">
              {courses.map((c, i) => <CourseCard key={c.id} course={c} delay={i * 90} />)}
            </div>
          </div>
        </section>
      )}

      {/* ====== رشته‌های مهندسی ====== */}
      <section className="relative overflow-hidden bg-ink2/40 py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <SectionHead
            overline="مسیر یادگیری"
            title="رشته‌ات را انتخاب کن، شاخه‌ات را ببین"
            desc="دوره‌ها به‌صورت درختی مرتب شده‌اند: رشتهٔ مهندسی ← شاخهٔ تخصصی ← دوره. مسیرت را مرحله‌به‌مرحله جلو برو."
          />
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {majors.map((m, i) => {
              const Icon = MAJOR_ICONS[m.icon];
              const acts = courses.filter((c) => c.majorId === m.id);
              return (
                <Reveal key={m.id} delay={(i % 4) * 90} className="h-full">
                  <Link
                    to={`/courses/${m.id}`}
                    className="card-hover group flex h-full flex-col rounded-2xl border border-slate-800 bg-ink2/70 p-5 transition hover:border-turq/40"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-turq/10 text-turq transition group-hover:bg-turq/20">
                        <Icon className="h-6 w-6" />
                      </span>
                      {acts.length > 0 ? <OpenBadge /> : <SoonBadge />}
                    </div>
                    <h3 className="mt-4 font-display text-xl leading-snug text-slate-100 transition group-hover:text-turq">{m.title}</h3>
                    <p className="mt-1.5 text-xs leading-6 text-slate-500">{fa(m.cats.length)} شاخهٔ تخصصی</p>
                    <span className="mt-auto flex items-center gap-1.5 pt-4 text-xs font-black text-slate-500 transition group-hover:text-turq">
                      مشاهدهٔ شاخه‌ها
                      <IcArrow className="h-3.5 w-3.5" />
                    </span>
                  </Link>
                </Reveal>
              );
            })}
          </div>
        </div>
      </section>

      {/* ====== مرکز یادگیری ====== */}
      <section className="py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <SectionHead
            overline="فایل‌ها و مطالب آموزشی"
            title="مرکز یادگیری رَدِ راه"
            desc="به‌جز دوره‌ها، یک کتابخانهٔ در حال رشد: جزوه‌ها و منابع تخصصی در یک‌سو و مقالات آموزشی و فناوری در سوی دیگر."
          />
          <div className="grid gap-6 lg:grid-cols-2">
            <Reveal>
              <Link
                to="/learn/files"
                className="card-hover group flex h-full flex-col rounded-2xl border border-slate-800 bg-ink2/70 p-7 transition hover:border-turq/50"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-turq/10 text-turq">
                    <IcDownload className="h-7 w-7" />
                  </span>
                  {state.files.length > 0 ? (
                    <span className="rounded-full bg-turq/15 px-3 py-1 text-[11px] font-black text-turq">
                      {fa(state.files.length)} فایل قابل دانلود
                    </span>
                  ) : (
                    <SoonBadge />
                  )}
                </div>
                <h3 className="mt-5 font-display text-2xl text-slate-50 transition group-hover:text-turq">فایل‌های آموزشی</h3>
                <p className="mt-3 leading-8 text-slate-400">
                  {state.files.length > 0
                    ? "بسته‌های مقاله و منابع تخصصی مهندسی با متن، تصویر و فهرست منابع؛ همین حالا قابل دانلود. جزوه‌ها، کتاب‌ها و اسلایدهای درسی به‌تدریج اضافه می‌شود."
                    : "جزوه‌های آموزشی، کتاب‌ها و منابع، اسلایدهای درسی، پروژه‌ها و نمونه‌تمرین‌ها؛ دسته‌بندی‌شده بر اساس رشتهٔ مهندسی، حوزهٔ خودرو و دروس پایه. اولین فایل‌ها به‌زودی منتشر می‌شود."}
                </p>
                <span className="mt-auto flex items-center gap-2 pt-6 text-sm font-black text-turq">
                  رفتن به فایل‌ها
                  <IcArrow className="h-4 w-4 transition group-hover:-translate-x-1" />
                </span>
              </Link>
            </Reveal>
            <Reveal delay={120}>
              <Link
                to="/learn/articles"
                className="card-hover group flex h-full flex-col rounded-2xl border border-slate-800 bg-ink2/70 p-7 transition hover:border-saff/50"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-saff/10 text-saff">
                    <IcNews className="h-7 w-7" />
                  </span>
                  {state.articles.length > 0 ? (
                    <span className="rounded-full bg-saff/15 px-3 py-1 text-[11px] font-black text-saff">
                      {fa(state.articles.length)} مقالهٔ منتشرشده
                    </span>
                  ) : (
                    <SoonBadge />
                  )}
                </div>
                <h3 className="mt-5 font-display text-2xl text-slate-50 transition group-hover:text-saff">مقالات و محتوای آموزشی</h3>
                <p className="mt-3 leading-8 text-slate-400">
                  محتوای کاربردی و علمی؛ از آموزش مفاهیم پایهٔ مهندسی و نرم‌افزارهای تخصصی تا فناوری خودرو، هوش مصنوعی و
                  معرفی فناوری‌های جدید.{" "}
                  {state.articles.length > 0
                    ? "مقالات منتشرشده با متن کامل، تصویر و ابزار تعاملی از همین حالا در دسترس است."
                    : "نخستین مقالات به‌زودی منتشر می‌شود."}
                </p>
                <span className="mt-auto flex items-center gap-2 pt-6 text-sm font-black text-saff">
                  رفتن به مقالات
                  <IcArrow className="h-4 w-4 transition group-hover:-translate-x-1" />
                </span>
              </Link>
            </Reveal>
          </div>
        </div>
      </section>

      {/* ====== دوره‌های تخصصی خودرو ====== */}
      <section className="relative overflow-hidden border-y border-slate-800 bg-deep/40 py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <SectionHead
            overline="صنعت خودرو"
            title="دوره‌های تخصصی خودرو"
            desc="از طراحی خودرو و موتورهای احتراق داخلی تا خودروهای الکتریکی و صنایع خودروسازی؛ نقشهٔ آموزشی کامل صنعت خودرو."
          />
          <div className="flex flex-wrap gap-2.5">
            {autoTopics.map((t, i) => (
              <Reveal key={t.id} delay={i * 60}>
                {t.course ? (
                  /* حوزه با دورهٔ فعال → صفحهٔ دوره */
                  <Link
                    to={coursePath(t.course)}
                    className="inline-flex items-center gap-2 rounded-full border border-saff/40 bg-ink2/70 px-4 py-2 text-xs font-bold text-slate-200 transition hover:border-saff/70 hover:text-saff"
                  >
                    {t.title}
                    <span className="text-[10px] font-black text-saff">ثبت‌نام فعال</span>
                  </Link>
                ) : (
                  <span className="inline-flex items-center gap-2 rounded-full border border-slate-700 bg-ink2/70 px-4 py-2 text-xs font-bold text-slate-300">
                    {t.title}
                    <span className="text-[10px] font-black text-slate-500">به‌زودی</span>
                  </span>
                )}
              </Reveal>
            ))}
          </div>
          <Reveal delay={200}>
            <Link to="/auto" className="btn-turq mt-8">
              دیدن همهٔ حوزه‌های خودرو
              <IcArrow className="h-4 w-4" />
            </Link>
          </Reveal>
        </div>
      </section>

      {/* ====== معرفی رشته‌ها — به‌زودی ====== */}
      <section className="py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <Reveal>
            <Link
              to="/seminars"
              className="group flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-dashed border-slate-700 bg-ink2/40 p-6 transition hover:border-turq/40 sm:p-7"
            >
              <div className="flex items-center gap-4">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-slate-800 text-slate-400">
                  <IcRoute className="h-6 w-6" />
                </span>
                <div>
                  <p className="font-display text-xl text-slate-100">معرفی رشته‌ها</p>
                  <p className="mt-1 text-sm text-slate-500">معرفی کامل رشته‌های دانشگاهی، بازار کار و مسیر تحصیلی</p>
                </div>
              </div>
              <div className="flex items-center gap-4">
                <SoonBadge />
                <IcArrow className="h-5 w-5 text-turq transition group-hover:-translate-x-1" />
              </div>
            </Link>
          </Reveal>
        </div>
      </section>

      {/* ====== دعوت نهایی ====== */}
      <section className="relative overflow-hidden py-24">
        <div className="absolute inset-0 bg-gradient-to-b from-ink via-pine/40 to-ink" />
        <div className="relative mx-auto max-w-3xl px-4 text-center sm:px-6">
          <Reveal>
            <h2 className="font-display text-4xl leading-tight text-slate-50 sm:text-5xl">
              مسیر مهندسی‌ات را <span className="text-saff">امروز</span> شروع کن.
            </h2>
            <p className="mx-auto mt-4 max-w-xl leading-8 text-slate-400">
              حساب رایگان بساز تا دوره‌های ثبت‌نام‌شده‌ات، کیف پول و اطلاع‌رسانی دوره‌های جدید یک‌جا مدیریت شود.
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-4">
              <Link to="/signup" className="btn-saff px-8 py-3.5 text-base">ساخت حساب رایگان</Link>
              <Link to="/courses" className="btn-ghost px-8 py-3.5 text-base">دیدن دوره‌ها</Link>
            </div>
          </Reveal>
        </div>
      </section>
    </>
  );
}
