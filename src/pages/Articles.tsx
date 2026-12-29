import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { ARTICLE_CATS, readingTime, sortArticles, type Article } from "../lib/articles";
import { extractToc } from "../lib/md";
import { fa, jDate } from "../lib/data";
import { useStore } from "../lib/store";
import Markdown from "../components/Markdown";
import { ArticleSchematic, ArticleWidget } from "../components/ArticleWidgets";
import {
  Avatar, Crumbs, IcArrow, IcClock, IcNews, IcSearch, IcSend, IcX, Reveal, SectionHead,
} from "../lib/ui";

/* ============================================================
   کارت مقاله — یکدست در همهٔ فهرست‌ها
   ============================================================ */
export function ArticleCard({ a, delay = 0 }: { a: Article; delay?: number }) {
  return (
    <Reveal delay={delay} className="h-full">
      <Link
        to={`/learn/articles/${a.id}`}
        className="card-hover group flex h-full flex-col overflow-hidden rounded-2xl border border-slate-800 bg-ink2/70 transition hover:border-saff/40"
      >
        <div className="relative aspect-[16/9] overflow-hidden bg-ink2">
          {a.coverSmall || a.cover ? (
            <img
              src={a.coverSmall ?? a.cover}
              alt={a.coverAlt ?? a.title}
              className="h-full w-full object-cover transition duration-700 group-hover:scale-105"
              loading="lazy"
              decoding="async"
            />
          ) : (
            <div className="dotgrid flex h-full items-center justify-center">
              <IcNews className="h-10 w-10 text-turq/30 transition duration-500 group-hover:text-turq/60" />
            </div>
          )}
          <span className="absolute right-3 top-3 rounded-full bg-ink/90 px-3 py-1 text-[10px] font-black text-saff backdrop-blur-sm">
            {a.category}
          </span>
        </div>
        <div className="flex flex-1 flex-col p-5">
          <h3 className="line-clamp-2 font-display text-xl leading-snug text-slate-50 transition group-hover:text-saff">
            {a.title}
          </h3>
          <p className="mt-2 line-clamp-2 text-xs leading-6 text-slate-400">{a.intro}</p>
          <div className="mt-auto flex items-center gap-3 border-t border-slate-800 pt-4 text-[11px] text-slate-500">
            {a.author && (
              <span className="flex items-center gap-2">
                <Avatar name={a.author} className="h-7 w-7 text-[9px]" />
                <span className="font-bold text-slate-300">{a.author}</span>
              </span>
            )}
            <span className="flex items-center gap-1">
              <IcClock className="h-3.5 w-3.5 text-turq" />
              {fa(readingTime(a))} دقیقه مطالعه
            </span>
            {a.date && <span className="mr-auto">{jDate(a.date)}</span>}
          </div>
        </div>
      </Link>
    </Reveal>
  );
}

/* ============================================================
   فهرست مقالات — تجربهٔ مجله‌ای (الهام از زومیت)
   ============================================================ */
export function ArticlesHome() {
  const { state } = useStore();
  const [cat, setCat] = useState<string>("all");
  const [q, setQ] = useState("");

  const sorted = useMemo(() => sortArticles(state.articles), [state.articles]);

  /* دسته‌های دارای مقاله + تعداد */
  const cats = useMemo(() => {
    const m = new Map<string, number>();
    sorted.forEach((a) => m.set(a.category, (m.get(a.category) ?? 0) + 1));
    return [...m.entries()];
  }, [sorted]);

  const list = useMemo(() => {
    const query = q.trim();
    return sorted.filter((a) => {
      if (cat !== "all" && a.category !== cat) return false;
      if (query && !`${a.title} ${a.intro} ${(a.tags ?? []).join(" ")}`.includes(query)) return false;
      return true;
    });
  }, [sorted, cat, q]);

  const [featured, ...rest] = list;

  return (
    <>
      {/* ===== سربرگ مجله ===== */}
      <section className="dotgrid relative overflow-hidden pb-12 pt-28">
        <div className="pointer-events-none absolute -right-24 top-0 h-80 w-80 rounded-full bg-saff/8 blur-3xl" />
        <div className="pointer-events-none absolute -left-24 top-24 h-72 w-72 rounded-full bg-turq/8 blur-3xl" />
        <div className="relative mx-auto max-w-7xl px-4 sm:px-6">
          <Crumbs items={[{ label: "فایل‌ها و مطالب", to: "/learn" }, { label: "مجلهٔ مهندسی" }]} />
          <Reveal>
            <p className="mb-2 mt-5 flex items-center gap-2 text-sm font-bold text-saff">
              <span className="inline-block h-px w-8 bg-saff" /> مجلهٔ مهندسی رَدِ راه
            </p>
            <h1 className="max-w-3xl font-display text-4xl leading-tight text-slate-50 sm:text-5xl">
              مقالات و <span className="text-saff">تحلیل‌های فنی</span>
            </h1>
            <p className="mt-4 max-w-2xl leading-8 text-slate-400">
              تحلیل‌های کاربردی و علمی به قلم تحریریهٔ رَدِ راه؛ از برق خودرو و انتقال قدرت تا
              مفاهیم پایهٔ مهندسی و فناوری‌های نو — با ابزارهای تعاملی برای فهم بهتر.
            </p>
          </Reveal>
          {sorted.length > 0 && (
            <Reveal delay={120}>
              <div className="mt-8 flex max-w-xl items-center gap-2.5 rounded-2xl border border-slate-700 bg-ink2/80 px-4 py-2.5 transition focus-within:border-saff/60">
                <IcSearch className="h-5 w-5 shrink-0 text-slate-500" />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="جست‌وجو در عنوان، چکیده و برچسب‌ها…"
                  className="w-full bg-transparent text-sm text-slate-200 placeholder:text-slate-500 outline-none"
                  aria-label="جست‌وجوی مقالات"
                />
                {q && (
                  <button
                    onClick={() => setQ("")}
                    className="cursor-pointer rounded-lg p-1 text-slate-500 transition hover:bg-slate-800 hover:text-slate-200"
                    aria-label="پاک‌کردن جست‌وجو"
                  >
                    <IcX className="h-4 w-4" />
                  </button>
                )}
              </div>
            </Reveal>
          )}
        </div>
      </section>

      {/* ===== فهرست خالی؟ ===== */}
      {sorted.length === 0 ? (
        <section className="pb-24">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <Reveal>
              <div className="rounded-2xl border border-dashed border-slate-700 bg-ink2/50 p-10 text-center sm:p-14">
                <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-slate-800 text-slate-400">
                  <IcNews className="h-8 w-8" />
                </span>
                <h3 className="mt-4 font-display text-2xl text-slate-100">اولین مقالات به‌زودی منتشر می‌شود</h3>
                <p className="mx-auto mt-2 max-w-md text-sm leading-7 text-slate-400">
                  تحریریهٔ رَدِ راه در حال آماده‌سازی مقالات آموزشی است؛ ساختار مجله، صفحهٔ مقاله و
                  ابزارهای تعاملی از همین حالا آماده است.
                </p>
                <div className="mt-6 flex flex-wrap justify-center gap-3">
                  <Link to="/contact" className="btn-turq">پیگیری انتشار مقالات</Link>
                  <Link to="/learn/files" className="btn-ghost">دیدن فایل‌های آموزشی</Link>
                </div>
              </div>
            </Reveal>
          </div>
        </section>
      ) : (
        <>
          {/* ===== مقالهٔ منتخب ===== */}
          {featured && (
            <section className="relative overflow-hidden border-y border-slate-800 bg-deep/40 py-12">
              <div className="mx-auto max-w-7xl px-4 sm:px-6">
                <Reveal>
                  <Link
                    to={`/learn/articles/${featured.id}`}
                    className="card-hover group grid overflow-hidden rounded-3xl border border-slate-800 bg-ink2 lg:grid-cols-2"
                  >
                    <div className="relative aspect-[16/9] overflow-hidden lg:aspect-auto lg:min-h-[360px]">
                      {(featured.cover || featured.coverSmall) && (
                        <img
                          src={featured.coverSmall ?? featured.cover}
                          srcSet={featured.coverSmall && featured.cover
                            ? `${featured.coverSmall} 800w, ${featured.cover} 1600w`
                            : undefined}
                          sizes="(max-width: 1024px) 100vw, 50vw"
                          alt={featured.coverAlt ?? featured.title}
                          className="absolute inset-0 h-full w-full object-cover transition duration-700 group-hover:scale-[1.03]"
                        />
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-ink2/70 via-transparent to-transparent lg:bg-gradient-to-l" />
                    </div>
                    <div className="flex flex-col justify-center p-6 sm:p-9">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="rounded-full bg-saff/12 px-3.5 py-1.5 text-[11px] font-black text-saff">
                          {featured.category}
                        </span>
                        <span className="flex items-center gap-1 text-[11px] font-bold text-slate-400">
                          <IcClock className="h-3.5 w-3.5 text-turq" />
                          {fa(readingTime(featured))} دقیقه مطالعه
                        </span>
                      </div>
                      <h2 className="mt-4 font-display text-2xl leading-snug text-slate-50 transition group-hover:text-saff sm:text-[2rem]">
                        {featured.title}
                      </h2>
                      <p className="mt-3 line-clamp-3 leading-8 text-slate-400">{featured.intro}</p>
                      <span className="mt-6 flex items-center gap-2 text-sm font-black text-saff">
                        خواندن مقاله
                        <IcArrow className="h-4 w-4 transition group-hover:-translate-x-1" />
                      </span>
                    </div>
                  </Link>
                </Reveal>
              </div>
            </section>
          )}

          {/* ===== فیلتر دسته‌ها ===== */}
          <section className="py-12">
            <div className="mx-auto max-w-7xl px-4 sm:px-6">
              <Reveal>
                <div className="flex flex-wrap items-center gap-2">
                  {[{ id: "all", title: "همهٔ موضوع‌ها", count: sorted.length }, ...cats.map(([id, count]) => ({ id, title: id, count }))].map((fl) => (
                    <button
                      key={fl.id}
                      onClick={() => setCat(fl.id)}
                      className={`flex cursor-pointer items-center gap-2 rounded-full border px-4 py-1.5 text-xs font-black transition ${
                        cat === fl.id
                          ? "border-saff bg-saff/12 text-saff"
                          : "border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200"
                      }`}
                    >
                      {fl.title}
                      <span className={`text-[10px] font-bold ${cat === fl.id ? "text-saff/80" : "text-slate-600"}`}>
                        {fa(fl.count)}
                      </span>
                    </button>
                  ))}
                </div>
              </Reveal>
            </div>
          </section>

          {/* ===== شبکهٔ مقالات ===== */}
          <section className="pb-24">
            <div className="mx-auto max-w-7xl px-4 sm:px-6">
              {rest.length > 0 ? (
                <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                  {rest.map((a, i) => <ArticleCard key={a.id} a={a} delay={(i % 3) * 90} />)}
                </div>
              ) : !featured ? (
                <Reveal>
                  <div className="rounded-2xl border border-dashed border-slate-700 bg-ink2/50 p-10 text-center">
                    <p className="font-display text-xl text-slate-100">موردی با این فیلترها پیدا نشد</p>
                    <p className="mt-2 text-sm text-slate-500">جست‌وجو یا دستهٔ دیگری را امتحان کن.</p>
                    <button
                      onClick={() => { setCat("all"); setQ(""); }}
                      className="btn-ghost mt-5"
                    >
                      نمایش همهٔ مقالات
                    </button>
                  </div>
                </Reveal>
              ) : null}
            </div>
          </section>
        </>
      )}
    </>
  );
}

/* ============================================================
   صفحهٔ مقاله — خواندن روی «کاغذ» با تایپوگرافی تحریریه‌ای
   ============================================================ */
export function ArticleDetail() {
  const { id } = useParams();
  const { state, toast } = useStore();
  const a = state.articles.find((x) => x.id === id);

  /* عنوان تب مرورگر */
  useEffect(() => {
    const base = "رَدِ راه | آموزش مهندسی، دوره‌های تخصصی و منابع آموزشی";
    if (a) document.title = `${a.title} | رَدِ راه`;
    return () => { document.title = base; };
  }, [a]);

  if (!a) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4 pt-16 text-center">
        <p className="font-display text-3xl text-slate-200">مقاله‌ای با این نشانی پیدا نشد!</p>
        <Link to="/learn/articles" className="btn-turq">بازگشت به مقالات</Link>
      </div>
    );
  }

  const toc = extractToc(a.body);
  const kicker = a.kicker ?? (["مجلهٔ مهندسی", "خودرو", a.category] as const);

  /* ویجت‌ها و شماتیک متن — کلید همان متن نشانه‌گذار \[...\] است */
  const widgets: Record<string, ReactNode> = {
    "ابزار تعاملی در نسخهٔ HTML": a.widget ? <ArticleWidget kind={a.widget} /> : null,
    "شماتیک اتصال سلول‌ها در نسخهٔ HTML": a.schematic ? <ArticleSchematic kind={a.schematic} /> : null,
  };

  /* مقالهٔ مرتبط پیشنهادی + موارد هم‌دسته */
  const related: Article[] = [];
  const rel = state.articles.find((x) => x.id === a.relatedId && x.id !== a.id);
  if (rel) related.push(rel);
  for (const x of sortArticles(state.articles)) {
    if (related.length >= 3) break;
    if (x.id !== a.id && x.id !== a.relatedId && x.category === a.category) related.push(x);
  }

  const goSection = (e: React.MouseEvent, sid: string) => {
    e.preventDefault();
    document.getElementById(sid)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const share = async () => {
    const url = window.location.href;
    if (navigator.share) {
      try { await navigator.share({ title: a.title, text: a.intro, url }); return; }
      catch { return; } /* کارگر به اشتراک‌گذاری را لغو کرد */
    }
    try {
      await navigator.clipboard.writeText(url);
      toast("نشانی مقاله کپی شد.");
    } catch {
      toast("کپی نشد؛ نشانی را از نوار نشانی مرورگر بردار.", "err");
    }
  };

  return (
    <>
      {/* نوار تیرهٔ بالای کاغذ */}
      <div className="border-b border-slate-800/80 bg-ink pb-7 pt-24 sm:pt-28">
        <div className="mx-auto max-w-3xl px-4 sm:px-6">
          <Crumbs items={[
            { label: "فایل‌ها و مطالب", to: "/learn" },
            { label: "مقالات", to: "/learn/articles" },
            { label: a.category },
          ]} />
        </div>
      </div>

      {/* کاغذ مطالعه */}
      <article className="paper relative shadow-[0_-14px_44px_rgba(2,8,16,0.45)]">
        <div className="mx-auto max-w-[768px] px-4 py-10 sm:px-6 sm:py-14">
          {/* سربرگ مجله */}
          <p className="flex flex-wrap items-center gap-2 text-[13px] font-bold text-turqd">
            <span>{kicker[0]}</span>
            <span className="text-inkp/30">/</span>
            <span>{kicker[1]}</span>
            <span className="text-inkp/30">/</span>
            <span className="text-saffd">{kicker[2]}</span>
          </p>

          <h1 className="mt-3 font-display text-[clamp(26px,5.2vw,40px)] leading-[1.5] text-inkp">
            {a.title}
          </h1>

          {/* لید */}
          <p className="mt-5 rounded-xl border-r-4 border-turqd bg-[#e8f5f2] p-4 text-[16px] leading-8 text-[#2c3e50] sm:p-5 sm:text-[17px]">
            {a.intro}
          </p>

          {/* نوار مشخصات */}
          <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-inkp/10 pb-5 text-xs font-bold text-[#435362]">
            <span className="flex items-center gap-1.5">
              <IcClock className="h-4 w-4 text-turqd" />
              {fa(readingTime(a))} دقیقه مطالعه
            </span>
            {a.author && (
              <span className="flex items-center gap-2">
                <Avatar name={a.author} className="h-7 w-7 text-[9px]" />
                <span>
                  <span className="block font-black text-inkp">{a.author}</span>
                  {a.authorRole && <span className="block text-[10px] font-normal">{a.authorRole}</span>}
                </span>
              </span>
            )}
            {a.date && <span>{jDate(a.date)}</span>}
            <button
              onClick={share}
              className="mr-auto flex cursor-pointer items-center gap-1.5 rounded-lg border border-inkp/15 bg-white/60 px-3.5 py-1.5 transition hover:border-saffd hover:text-saffd"
            >
              <IcSend className="h-3.5 w-3.5" />
              اشتراک‌گذاری مقاله
            </button>
          </div>

          {/* جلد */}
          {a.cover && (
            <figure className="mt-7">
              <img
                src={a.cover}
                srcSet={a.coverSmall ? `${a.coverSmall} 800w, ${a.cover} 1600w` : undefined}
                sizes="(max-width: 820px) 92vw, 730px"
                alt={a.coverAlt ?? a.title}
                width={1600}
                height={900}
                className="w-full rounded-2xl border border-inkp/10"
              />
              {a.coverCaption && <figcaption>{a.coverCaption}</figcaption>}
            </figure>
          )}

          {/* فهرست مطالب */}
          {toc.length >= 3 && (
            <nav className="mt-8 rounded-2xl border border-inkp/15 bg-white/70 p-4 sm:p-5" aria-label="فهرست مقاله">
              <p className="text-sm font-black text-inkp">در این مقاله</p>
              <ol className="mt-2.5 space-y-1">
                {toc.map((t) => (
                  <li key={t.id}>
                    <a
                      href={`#${t.id}`}
                      onClick={(e) => goSection(e, t.id)}
                      className="text-[13.5px] leading-7 text-turqd transition hover:text-saffd"
                    >
                      {t.text}
                    </a>
                  </li>
                ))}
              </ol>
            </nav>
          )}

          {/* متن مقاله */}
          <Markdown md={a.body} widgets={widgets} className="rr-prose mt-4" />

          {/* امضای تحریریه */}
          <div className="mt-10 border-t border-inkp/10 pt-5 text-center text-sm font-black text-turqd">
            رَدِ راه <span className="mx-2 text-inkp/30">/</span> رد راهتو گم نکن
          </div>
          <div className="mt-5 text-center">
            <Link
              to="/learn/articles"
              className="inline-flex items-center gap-2 text-xs font-bold text-turqd transition hover:text-saffd"
            >
              بازگشت به فهرست مقالات
              <IcArrow className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </article>

      {/* مقالات مرتبط */}
      {related.length > 0 && (
        <section className="py-16 sm:py-20">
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
