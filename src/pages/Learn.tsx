import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { FILE_CATS } from "../lib/learn";
import { ARTICLE_CATS, readingTime, type Article } from "../lib/articles";
import { fa, jDate } from "../lib/data";
import { useStore } from "../lib/store";
import { safeUrl } from "../lib/safeUrl";
import { ApiError, api } from "../lib/api";
import { toArticle } from "../lib/library";
import type { ArticleDto } from "@raderah/shared";
import {
  Avatar, Crumbs, IcArrow, IcClock, IcDownload, IcFile, IcNews, IcSearch,
  Reveal, SectionHead,
} from "../lib/ui";
import Markdown from "../components/Markdown";
import { ArticleSchematic, ArticleWidget } from "../components/ArticleWidgets";

/* ============================================================
   مرکز یادگیری — ورودی بخش «فایل‌ها و مطالب آموزشی»
   ============================================================ */
export function LearnHome() {
  const { state } = useStore();
  return (
    <>
      <section className="dotgrid relative overflow-hidden pb-12 pt-28">
        <div className="pointer-events-none absolute -left-24 top-0 h-80 w-80 rounded-full bg-turq/8 blur-3xl" />
        <div className="pointer-events-none absolute -right-24 top-24 h-72 w-72 rounded-full bg-saff/8 blur-3xl" />
        <div className="relative mx-auto max-w-7xl px-4 sm:px-6">
          <Reveal>
            <p className="mb-2 flex items-center gap-2 text-sm font-bold text-turq">
              <span className="inline-block h-px w-8 bg-turq" /> فایل‌ها و مطالب آموزشی
            </p>
            <h1 className="max-w-2xl font-display text-4xl leading-tight text-slate-50 sm:text-5xl">
              مرکز یادگیری <span className="text-saff">رَدِ راه</span>
            </h1>
            <p className="mt-4 max-w-2xl leading-8 text-slate-400">
              این بخش، مرجع محتوای آموزشی رَدِ راه است؛ از جزوه‌ها و منابع تخصصی مهندسی تا مقالات
              آموزشی و فناوری. ساختار دسته‌بندی از همین حالا آماده است و محتوای واقعی به‌تدریج منتشر می‌شود.
            </p>
          </Reveal>
        </div>
      </section>

      <section className="pb-24">
        <div className="mx-auto grid max-w-7xl gap-6 px-4 sm:px-6 lg:grid-cols-2">
          {/* فایل‌های آموزشی */}
          <Reveal>
            <Link
              to="/learn/files"
              className="card-hover group flex h-full flex-col rounded-2xl border border-slate-800 bg-ink2/70 p-7 transition hover:border-turq/50 sm:p-8"
            >
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-turq/10 text-turq transition group-hover:bg-turq/20">
                <IcDownload className="h-7 w-7" />
              </span>
              <h2 className="mt-5 font-display text-3xl text-slate-50 transition group-hover:text-turq">فایل‌های آموزشی</h2>
              <p className="mt-3 leading-8 text-slate-400">
                {state.files.length > 0
                  ? `بسته‌های مقاله و منابع تخصصی مهندسی با متن، تصویر و فهرست منابع؛ ${fa(state.files.length)} فایل همین حالا قابل دانلود است و فایل‌های تازه به‌تدریج اضافه می‌شود.`
                  : "جزوه‌های آموزشی، فایل‌های PDF، کتاب‌ها و منابع درسی، اسلایدها، پروژه‌ها و نمونه‌تمرین‌ها؛ دسته‌بندی‌شده بر اساس رشته و قابل دانلود."}
              </p>
              <div className="mt-5 flex flex-wrap gap-2">
                {FILE_CATS.map((cat) => (
                  <span key={cat} className="rounded-full border border-slate-700 bg-ink px-3 py-1 text-[11px] font-bold text-slate-400">
                    {cat}
                  </span>
                ))}
              </div>
              <span className="mt-auto flex items-center gap-2 pt-6 text-sm font-black text-turq">
                رفتن به فایل‌ها
                <IcArrow className="h-4 w-4 transition group-hover:-translate-x-1" />
              </span>
            </Link>
          </Reveal>

          {/* مقالات آموزشی */}
          <Reveal delay={120}>
            <Link
              to="/learn/articles"
              className="card-hover group flex h-full flex-col rounded-2xl border border-slate-800 bg-ink2/70 p-7 transition hover:border-saff/50 sm:p-8"
            >
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-saff/10 text-saff transition group-hover:bg-saff/20">
                <IcNews className="h-7 w-7" />
              </span>
              <h2 className="mt-5 font-display text-3xl text-slate-50 transition group-hover:text-saff">مقالات و محتوای آموزشی</h2>
              <p className="mt-3 leading-8 text-slate-400">
                مقالات کاربردی و علمی؛ از آموزش مفاهیم پایهٔ مهندسی و نرم‌افزارهای تخصصی تا فناوری خودرو،
                هوش مصنوعی و معرفی فناوری‌های جدید.
              </p>
              <div className="mt-5 flex flex-wrap gap-2">
                {ARTICLE_CATS.slice(0, 6).map((cat) => (
                  <span key={cat} className="rounded-full border border-slate-700 bg-ink px-3 py-1 text-[11px] font-bold text-slate-400">
                    {cat}
                  </span>
                ))}
              </div>
              <span className="mt-auto flex items-center gap-2 pt-6 text-sm font-black text-saff">
                رفتن به مقالات
                <IcArrow className="h-4 w-4 transition group-hover:-translate-x-1" />
              </span>
            </Link>
          </Reveal>
        </div>
      </section>
    </>
  );
}

/* ============================================================
   فایل‌های آموزشی — دسته‌بندی، جست‌وجو و دانلود
   ============================================================ */
export function LearnFiles() {
  const { state, libraryStatus, libraryError, refreshLibrary } = useStore();
  const [cat, setCat] = useState<string>("all");
  const [format, setFormat] = useState<string>("all");
  const [q, setQ] = useState("");

  const list = useMemo(() => {
    const query = q.trim();
    return state.files.filter((f) => {
      if (cat !== "all" && f.category !== cat) return false;
      if (format !== "all" && f.format !== format) return false;
      if (query && !`${f.title} ${f.desc}`.includes(query)) return false;
      return true;
    });
  }, [state.files, cat, format, q]);

  /* کتابخانه از سرور می‌آید (GET /files): تا بارگذاری تمام نشود اسکلت‌نما، در خطا پیام و دکمهٔ تلاش دوباره */
  const loading = (libraryStatus === "idle" || libraryStatus === "loading") && state.files.length === 0;
  const failed = libraryStatus === "error" && state.files.length === 0;
  const hasFiles = state.files.length > 0;

  return (
    <>
      <section className="dotgrid relative overflow-hidden pb-12 pt-28">
        <div className="pointer-events-none absolute -left-24 top-0 h-80 w-80 rounded-full bg-turq/8 blur-3xl" />
        <div className="relative mx-auto max-w-7xl px-4 sm:px-6">
          <Crumbs items={[{ label: "فایل‌ها و مطالب", to: "/learn" }, { label: "فایل‌های آموزشی" }]} />
          <Reveal>
            <h1 className="mt-5 max-w-2xl font-display text-4xl leading-tight text-slate-50 sm:text-5xl">
              فایل‌های <span className="text-turq">آموزشی</span>
            </h1>
            <p className="mt-4 max-w-2xl leading-8 text-slate-400">
              {hasFiles
                ? "جزوه‌ها، بسته‌های مقاله و منابع تخصصی مهندسی؛ دسته‌بندی‌شده، قابل جست‌وجو و رایگان قابل دانلود."
                : "جزوه‌ها، کتاب‌ها، اسلایدهای درسی و منابع تخصصی مهندسی؛ دسته‌بندی‌شده و قابل جست‌وجو. فایل‌های واقعی این بخش به‌زودی منتشر می‌شود."}
            </p>
            {hasFiles && (
              <p className="mt-2 flex flex-wrap items-center gap-2 text-xs font-bold text-slate-500">
                <span className="rounded-full bg-turq/12 px-3 py-1 font-black text-turq">{fa(state.files.length)} فایل در دسترس</span>
                <span>· دانلود مستقیم و بدون ثبت‌نام</span>
              </p>
            )}
          </Reveal>

          {/* فیلترها — فقط وقتی فایلی هست معنا دارند */}
          {hasFiles && (
            <Reveal delay={120}>
              <div className="mt-8 space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row">
                  <div className="relative flex-1">
                    <IcSearch className="absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                    <input
                      value={q}
                      onChange={(e) => setQ(e.target.value)}
                      placeholder="جست‌وجو در فایل‌ها…"
                      className="inp pr-10"
                    />
                  </div>
                  <select value={format} onChange={(e) => setFormat(e.target.value)} className="inp cursor-pointer sm:w-44" aria-label="قالب فایل">
                    <option value="all">همهٔ قالب‌ها</option>
                    {[...new Set(state.files.map((f) => f.format))].map((f) => <option key={f} value={f}>{f}</option>)}
                  </select>
                </div>
                <div className="flex flex-wrap gap-2">
                  {[{ id: "all", title: "همهٔ دسته‌ها" }, ...FILE_CATS.filter((c) => state.files.some((f) => f.category === c)).map((c) => ({ id: c, title: c }))].map((fl) => (
                    <button
                      key={fl.id}
                      onClick={() => setCat(fl.id)}
                      className={`cursor-pointer rounded-full border px-4 py-1.5 text-xs font-black transition ${
                        cat === fl.id ? "border-turq bg-turq/12 text-turq" : "border-slate-700 text-slate-400 hover:border-slate-500"
                      }`}
                    >
                      {fl.title}
                    </button>
                  ))}
                </div>
              </div>
            </Reveal>
            )}
        </div>
      </section>

      <section className="pb-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          {failed ? (
            <Reveal>
              <div className="rounded-2xl border border-coral/40 bg-coral/5 p-10 text-center sm:p-14">
                <h3 className="font-display text-2xl text-slate-100">بارگذاری فایل‌ها ممکن نشد</h3>
                <p className="mx-auto mt-2 max-w-md text-sm leading-7 text-slate-400">{libraryError ?? "ارتباط با سرور برقرار نشد."}</p>
                <button onClick={() => void refreshLibrary()} className="btn-turq mt-6">تلاش دوباره</button>
              </div>
            </Reveal>
          ) : loading ? (
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="در حال بارگذاری فایل‌ها">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-56 animate-pulse rounded-2xl border border-slate-800 bg-ink2/60" />
              ))}
            </div>
          ) : list.length === 0 ? (
            <Reveal>
              <div className="rounded-2xl border border-dashed border-slate-700 bg-ink2/50 p-10 text-center sm:p-14">
                <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-slate-800 text-slate-400">
                  <IcDownload className="h-8 w-8" />
                </span>
                <h3 className="mt-4 font-display text-2xl text-slate-100">
                  {state.files.length === 0 ? "اولین فایل‌های آموزشی به‌زودی منتشر می‌شود" : "فایلی با این فیلترها پیدا نشد"}
                </h3>
                <p className="mx-auto mt-2 max-w-md text-sm leading-7 text-slate-400">
                  {state.files.length === 0
                    ? "ساختار دسته‌بندی، جست‌وجو و دانلود این بخش از همین حالا آماده است؛ جزوه‌ها، کتاب‌ها و منابع تخصصی واقعی به‌زودی اینجا قرار می‌گیرد."
                    : "فیلترها را عوض کن یا عبارت دیگری جست‌وجو کن."}
                </p>
                <div className="mt-6 flex flex-wrap justify-center gap-3">
                  {state.files.length > 0 && (
                    <button onClick={() => { setCat("all"); setFormat("all"); setQ(""); }} className="btn-turq">پاک‌کردن فیلترها</button>
                  )}
                  <Link to="/contact" className="btn-ghost">پیگیری انتشار منابع</Link>
                  <Link to="/learn/articles" className="btn-ghost">دیدن مقالات آموزشی</Link>
                </div>
              </div>
            </Reveal>
          ) : (
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {list.map((f, i) => (
                <Reveal key={f.id} delay={(i % 3) * 90} className="h-full">
                  <div className="card-hover flex h-full flex-col rounded-2xl border border-slate-800 bg-ink2/70 p-5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-turq/10 text-turq">
                        <IcFile className="h-5 w-5" />
                      </span>
                      <span className="rounded-lg bg-ink px-2.5 py-1 text-[10px] font-black text-slate-400">{f.format}</span>
                    </div>
                    <h3 className="mt-3.5 text-sm font-black leading-6 text-slate-100">{f.title}</h3>
                    <p className="mt-1.5 line-clamp-3 text-xs leading-6 text-slate-400">{f.desc}</p>
                    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-slate-500">
                      <span className="rounded-full bg-pine/60 px-2.5 py-1 font-bold text-turq">{f.category}</span>
                      {f.size && <span>{f.size}</span>}
                      <span>{jDate(f.createdAt)}</span>
                    </div>
                    {/* دانلود از مسیر API (files/:id/download): فایل‌های ذخیره‌شده استریم می‌شوند و دسترسی فایل‌های محدود همین‌جا بررسی می‌شود */}
                    <div className="mt-auto pt-4">
                      <a href={f.url} download rel="noreferrer" className="btn-turq w-full justify-center text-xs">
                        <IcDownload className="h-4 w-4" />
                        دانلود
                      </a>
                    </div>
                  </div>
                </Reveal>
              ))}
            </div>
          )}
        </div>
      </section>
    </>
  );
}

/* ============================================================
   مقالات آموزشی — تجربهٔ محتوایی و تحریریه‌ای
   ============================================================ */

/* کارت مقاله — در فهرست و بخش «مقالات مرتبط» استفاده می‌شود */
function ArticleCard({ a, delay = 0, big = false }: { a: Article; delay?: number; big?: boolean }) {
  return (
    <Reveal delay={delay} className="h-full">
      <Link
        to={`/learn/articles/${a.id}`}
        className={`card-hover group flex h-full flex-col overflow-hidden rounded-2xl border border-slate-800 bg-ink2/70 ${
          big ? "lg:flex-row" : ""
        }`}
      >
        {/* جلد مقاله */}
        <div className={`relative overflow-hidden ${big ? "h-52 lg:h-auto lg:w-2/5" : "h-44"}`}>
          {safeUrl(a.coverSmall ?? a.cover) ? (
            <img
              src={safeUrl(a.coverSmall ?? a.cover)}
              alt={a.coverAlt ?? a.title}
              className="h-full w-full object-cover transition duration-700 group-hover:scale-105"
              loading="lazy"
            />
          ) : (
            <div className="dotgrid flex h-full items-center justify-center bg-ink">
              <IcNews className="h-12 w-12 text-turq/30 transition duration-500 group-hover:text-turq/60" />
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-ink2/80 to-transparent" />
          <span className="absolute right-3 top-3 rounded-full bg-ink/90 px-3 py-1 text-[10px] font-black text-turq backdrop-blur-sm">
            {a.category}
          </span>
        </div>
        <div className={`flex flex-1 flex-col p-5 ${big ? "sm:p-7" : ""}`}>
          <h3 className={`font-display leading-snug text-slate-50 transition group-hover:text-turq ${big ? "text-2xl sm:text-3xl" : "text-xl"}`}>
            {a.title}
          </h3>
          <p className={`mt-2 line-clamp-3 leading-7 text-slate-400 ${big ? "text-sm" : "mt-2.5 text-xs leading-6 line-clamp-2"}`}>
            {a.intro}
          </p>
          <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-slate-800 pt-4 text-[11px] text-slate-500">
            {a.author ? (
              <>
                <Avatar name={a.author} className="h-7 w-7 text-[9px]" />
                <span className="font-bold text-slate-300">{a.author}</span>
              </>
            ) : (
              <span className="font-bold text-slate-300">تحریریهٔ رَدِ راه</span>
            )}
            <span className="flex items-center gap-1"><IcClock className="h-3.5 w-3.5 text-turq" />{fa(readingTime(a))} دقیقه مطالعه</span>
            {a.date ? <span className="mr-auto">{jDate(a.date)}</span> : null}
          </div>
        </div>
      </Link>
    </Reveal>
  );
}

export function LearnArticles() {
  const { state } = useStore();
  const [cat, setCat] = useState<string>("all");

  const list = useMemo(
    () => state.articles.filter((a) => cat === "all" || a.category === cat),
    [state.articles, cat],
  );
  const [featured, ...rest] = list;

  return (
    <>
      <section className="dotgrid relative overflow-hidden pb-12 pt-28">
        <div className="pointer-events-none absolute -right-24 top-0 h-80 w-80 rounded-full bg-saff/8 blur-3xl" />
        <div className="relative mx-auto max-w-7xl px-4 sm:px-6">
          <Crumbs items={[{ label: "فایل‌ها و مطالب", to: "/learn" }, { label: "مقالات آموزشی" }]} />
          <Reveal>
            <h1 className="mt-5 max-w-2xl font-display text-4xl leading-tight text-slate-50 sm:text-5xl">
              مقالات و <span className="text-saff">محتوای آموزشی</span>
            </h1>
            <p className="mt-4 max-w-2xl leading-8 text-slate-400">
              محتوای کاربردی و علمی برای دانش‌آموزان و دانشجویان مهندسی؛ از مفاهیم پایه و آموزش نرم‌افزارهای
              تخصصی تا فناوری خودرو، هوش مصنوعی و فناوری‌های نو.
            </p>
          </Reveal>
          <Reveal delay={120}>
            <div className="mt-8 flex flex-wrap gap-2">
              {[{ id: "all", title: "همهٔ موضوع‌ها" }, ...ARTICLE_CATS.map((c) => ({ id: c, title: c }))].map((fl) => (
                <button
                  key={fl.id}
                  onClick={() => setCat(fl.id)}
                  className={`cursor-pointer rounded-full border px-4 py-1.5 text-xs font-black transition ${
                    cat === fl.id ? "border-saff bg-saff/12 text-saff" : "border-slate-700 text-slate-400 hover:border-slate-500"
                  }`}
                >
                  {fl.title}
                </button>
              ))}
            </div>
          </Reveal>
        </div>
      </section>

      <section className="pb-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          {list.length === 0 ? (
            <Reveal>
              <div className="rounded-2xl border border-dashed border-slate-700 bg-ink2/50 p-10 text-center sm:p-14">
                <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-slate-800 text-slate-400">
                  <IcNews className="h-8 w-8" />
                </span>
                <h3 className="mt-4 font-display text-2xl text-slate-100">اولین مقالات به‌زودی منتشر می‌شود</h3>
                <p className="mx-auto mt-2 max-w-md text-sm leading-7 text-slate-400">
                  تیم تحریریهٔ رَدِ راه در حال آماده‌سازی مقالات آموزشی است؛ ساختار موضوع‌بندی و صفحهٔ مقاله از همین حالا آماده است.
                </p>
                <div className="mt-6 flex flex-wrap justify-center gap-3">
                  <Link to="/contact" className="btn-turq">پیگیری انتشار مقالات</Link>
                  <Link to="/learn/files" className="btn-ghost">دیدن فایل‌های آموزشی</Link>
                </div>
              </div>
            </Reveal>
          ) : (
            <div className="space-y-6">
              {featured && <ArticleCard a={featured} big />}
              {rest.length > 0 && (
                <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                  {rest.map((a, i) => <ArticleCard key={a.id} a={a} delay={(i % 3) * 90} />)}
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </>
  );
}

/* ============================================================
   صفحهٔ مقاله — خواندن با تایپوگرافی تحریریه‌ای
   ============================================================ */
export function ArticleDetail() {
  const { id } = useParams();
  const { state, libraryStatus } = useStore();
  /* متن کامل مقاله از سرور خوانده می‌شود (فهرست بدون متن است)؛ کارمند پیش‌نویس را هم می‌بیند */
  const [full, setFull] = useState<Article | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    let alive = true;
    setFull(null);
    setMissing(false);
    if (!id) return;
    api<ArticleDto>(`articles/${encodeURIComponent(id)}`)
      .then((d) => { if (alive) setFull(toArticle(d)); })
      .catch(() => { if (alive) setMissing(true); });
    return () => { alive = false; };
  }, [id]);

  const a = full ?? state.articles.find((x) => x.id === id);
  if (!a && (missing || (libraryStatus === "ready" && !full))) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4 pt-16 text-center">
        <p className="font-display text-3xl text-slate-200">مقاله‌ای با این نشانی پیدا نشد!</p>
        <Link to="/learn/articles" className="btn-turq">بازگشت به مقالات</Link>
      </div>
    );
  }

  if (!a) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center px-4 pt-16">
        <p className="text-sm text-slate-500">در حال بارگذاری مقاله…</p>
      </div>
    );
  }


  /* ویجت‌های تعاملی متن — کلید همان متن نشانه‌گذار \[...\] است */
  const widgets: Record<string, ReactNode> = {
    "ابزار تعاملی در نسخهٔ HTML": a.widget ? <ArticleWidget kind={a.widget} /> : null,
    "شماتیک اتصال سلول‌ها در نسخهٔ HTML": a.schematic ? <ArticleSchematic kind={a.schematic} /> : null,
  };

  const related = state.articles.filter((x) => x.id !== a.id && x.category === a.category).slice(0, 3);

  return (
    <>
      <article className="dotgrid relative overflow-hidden pb-10 pt-28">
        <div className="pointer-events-none absolute -left-24 top-0 h-80 w-80 rounded-full bg-turq/8 blur-3xl" />
        <div className="relative mx-auto max-w-3xl px-4 sm:px-6">
          <Crumbs items={[
            { label: "فایل‌ها و مطالب", to: "/learn" },
            { label: "مقالات", to: "/learn/articles" },
            { label: a.category },
          ]} />

          <span className="mt-6 inline-flex rounded-full bg-turq/12 px-3.5 py-1.5 text-[11px] font-black text-turq">{a.category}</span>
          <h1 className="mt-4 font-display text-3xl leading-tight text-slate-50 sm:text-4xl">{a.title}</h1>

          <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-slate-800 pb-6 text-xs text-slate-500">
            {a.author ? (
              <span className="flex items-center gap-2">
                <Avatar name={a.author} className="h-8 w-8 text-[10px]" />
                <span>
                  <span className="block font-black text-slate-200">{a.author}</span>
                  {a.authorRole && <span className="block text-[10px]">{a.authorRole}</span>}
                </span>
              </span>
            ) : (
              <span className="flex items-center gap-2">
                <Avatar name="تحریریهٔ رَدِ راه" className="h-8 w-8 text-[10px]" />
                <span className="block font-black text-slate-200">تحریریهٔ رَدِ راه</span>
              </span>
            )}
            <span className="flex items-center gap-1.5"><IcClock className="h-4 w-4 text-turq" />{fa(readingTime(a))} دقیقه مطالعه</span>
            {a.date ? <span>{jDate(a.date)}</span> : null}
          </div>

          {/* چکیده */}
          <p className="mt-6 border-r-2 border-saff pr-4 text-base leading-9 text-slate-300">{a.intro}</p>

          {/* جلد */}
          {a.cover && safeUrl(a.cover) && (
            <figure className="mt-8">
              <img
                src={safeUrl(a.cover)}
                alt={a.coverAlt ?? a.title}
                className="w-full rounded-2xl border border-slate-800 object-cover"
                loading="lazy"
              />
              {a.coverCaption && (
                <figcaption className="mt-2.5 border-r-2 border-saff pr-3 text-xs leading-6 text-slate-500">
                  {a.coverCaption}
                </figcaption>
              )}
            </figure>
          )}

          {/* متن مقاله — رندر Markdown با ابزارهای تعاملی */}
          <Markdown md={a.body} widgets={widgets} className="rr-prose rr-prose-dark mt-8 text-slate-300" />

          {/* نویسنده */}
          <div className="mt-10 flex items-center gap-4 rounded-2xl border border-slate-800 bg-ink2/70 p-5">
            <Avatar name={a.author ?? "تحریریهٔ رَدِ راه"} className="h-12 w-12 text-sm" />
            <div>
              <p className="text-sm font-black text-slate-100">{a.author ?? "تحریریهٔ رَدِ راه"}</p>
              <p className="mt-0.5 text-xs text-slate-500">{a.authorRole ?? "تیم تولید محتوای آموزشی رَدِ راه"}</p>
            </div>
          </div>
        </div>
      </article>

      {/* مقالات مرتبط */}
      {related.length > 0 && (
        <section className="pb-24">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <SectionHead overline="ادامهٔ مطالعه" title="مقالات مرتبط" />
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {related.map((x, i) => <ArticleCard key={x.id} a={x} delay={i * 90} />)}
            </div>
          </div>
        </section>
      )}
    </>
  );
}
