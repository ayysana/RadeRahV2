import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import type { ClassroomDto, ReviewDto } from "@raderah/shared";
import { safeUrl } from "../lib/safeUrl";
import { coursePath } from "../lib/courses";
import { useClassroom } from "../lib/roomit";
import { fa, money } from "../lib/data";
import { useStore } from "../lib/store";
import { api } from "../lib/api";
import {
  Avatar, CourseArt, Crumbs, IcArrow, IcBolt, IcCap, IcCheck, IcClock, IcCog,
  IcCalendar, IcHeadset, IcLock, IcShield, IcUsers, IcWallet, MAJOR_ICONS, OpenBadge, Reveal,
  SectionHead, SoonBadge, Stars,
} from "../lib/ui";
import CourseCard from "../components/CourseCard";

/* ---------- صفحهٔ یافت‌نشد ---------- */
function Missing({ msg }: { msg: string }) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4 pt-16 text-center">
      <p className="font-display text-3xl text-slate-200">{msg}</p>
      <Link to="/courses" className="btn-turq">بازگشت به دوره‌ها</Link>
    </div>
  );
}

/* ============================================================
   ۱) فهرست رشته‌های مهندسی — ورودی ساختار درختی دوره‌ها
   ============================================================ */
export function Courses() {
  const { courses, majors } = useStore();

  return (
    <>
      <section className="dotgrid relative overflow-hidden pb-12 pt-28">
        <div className="pointer-events-none absolute -left-24 top-0 h-80 w-80 rounded-full bg-turq/8 blur-3xl" />
        <div className="relative mx-auto max-w-7xl px-4 sm:px-6">
          <Reveal>
            <p className="mb-2 flex items-center gap-2 text-sm font-bold text-turq">
              <span className="inline-block h-px w-8 bg-turq" /> دوره‌های تخصصی
            </p>
            <h1 className="max-w-2xl font-display text-4xl leading-tight text-slate-50 sm:text-5xl">
              از رشتهٔ <span className="text-turq">ریاضی و فیزیک</span> تا <span className="text-saff">مهندسی تخصصی</span>
            </h1>
            <p className="mt-4 max-w-2xl leading-8 text-slate-400">
              مسیر یادگیری را رشته‌به‌رشته و شاخه‌به‌شاخه دنبال کن. دوره‌های فعال با نشان «ثبت‌نام فعال» و
              حوزه‌های در حال توسعه با برچسب «به‌زودی» به‌روشنی از هم تفکیک شده‌اند.
            </p>
          </Reveal>
        </div>
      </section>

      {/* دوره‌های فعال — اولویت بصری */}
      {courses.length > 0 && (
        <section className="relative overflow-hidden bg-ink2/40 py-16">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <SectionHead
              overline="همین حالا"
              title="دوره‌های فعال — ثبت‌نام باز است"
              desc="دو دورهٔ تخصصی با ارائهٔ شرکت ایپکو ایران‌خودرو و مدرک معتبر ایران‌خودرو."
            />
            <div className="grid gap-6 md:grid-cols-2">
              {courses.map((c, i) => (
                <CourseCard key={c.id} course={c} delay={i * 90} />
              ))}
            </div>
          </div>
        </section>
      )}

      {/* رشته‌های مهندسی */}
      <section className="py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <SectionHead
            overline="ساختار دوره‌ها"
            title="رشتهٔ مهندسی‌ات را انتخاب کن"
            desc="هر رشتهٔ مهندسی، شاخه‌های تخصصی خودش را دارد؛ با انتخاب رشته، وارد شاخه‌ها و دوره‌های همان حوزه می‌شوی."
          />
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {majors.map((m, i) => {
              const Icon = MAJOR_ICONS[m.icon];
              const acts = courses.filter((c) => c.majorId === m.id);
              return (
                <Reveal key={m.id} delay={(i % 3) * 90} className="h-full">
                  <Link
                    to={`/courses/${m.id}`}
                    className="card-hover group flex h-full flex-col rounded-2xl border border-slate-800 bg-ink2/70 p-6 transition hover:border-turq/40"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-turq/10 text-turq transition duration-300 group-hover:bg-turq/20">
                        <Icon className="h-7 w-7" />
                      </span>
                      {acts.length > 0 ? <OpenBadge /> : <SoonBadge />}
                    </div>
                    <h3 className="mt-4 font-display text-2xl text-slate-100 transition group-hover:text-turq">{m.title}</h3>
                    <p className="mt-2 text-sm leading-7 text-slate-400">{m.desc}</p>
                    <div className="mt-auto flex items-center justify-between gap-2 border-t border-slate-800 pt-4 text-xs text-slate-500">
                      <span>{fa(m.cats.length)} شاخهٔ تخصصی</span>
                      {acts.length > 0 && <span className="font-black text-saff">{fa(acts.length)} دورهٔ فعال</span>}
                      <IcArrow className="h-4 w-4 text-turq transition group-hover:-translate-x-1" />
                    </div>
                  </Link>
                </Reveal>
              );
            })}
          </div>
        </div>
      </section>
    </>
  );
}

/* ============================================================
   ۲) صفحهٔ رشته — شاخه‌های تخصصی
   ============================================================ */
export function MajorPage() {
  const { majorId } = useParams();
  const { courses, getMajor } = useStore();
  const major = getMajor(majorId);
  if (!major) return <Missing msg="رشته‌ای با این نشانی پیدا نشد!" />;

  const Icon = MAJOR_ICONS[major.icon];
  const acts = courses.filter((c) => c.majorId === major.id);

  return (
    <>
      <section className="dotgrid relative overflow-hidden pb-12 pt-28">
        <div className="pointer-events-none absolute -left-24 top-0 h-80 w-80 rounded-full bg-turq/8 blur-3xl" />
        <div className="relative mx-auto max-w-7xl px-4 sm:px-6">
          <Crumbs items={[{ label: "دوره‌ها", to: "/courses" }, { label: major.title }]} />
          <div className="mt-6 flex flex-wrap items-center gap-5">
            <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-turq/30 bg-turq/10 text-turq">
              <Icon className="h-8 w-8" />
            </span>
            <div>
              <p className="text-xs font-bold text-slate-500">{major.en}</p>
              <h1 className="font-display text-4xl leading-tight text-slate-50 sm:text-5xl">{major.title}</h1>
            </div>
          </div>
          <p className="mt-4 max-w-2xl leading-8 text-slate-400">{major.desc}</p>
          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            <span className="rounded-full border border-slate-700 bg-ink2/70 px-3.5 py-1.5 text-xs font-bold text-slate-300">
              {fa(major.cats.length)} شاخهٔ تخصصی
            </span>
            {acts.length > 0 ? (
              <span className="rounded-full border border-saff/40 bg-saff/10 px-3.5 py-1.5 text-xs font-black text-saff">
                {fa(acts.length)} دورهٔ فعال — ثبت‌نام باز
              </span>
            ) : (
              <SoonBadge />
            )}
          </div>
        </div>
      </section>

      {/* دوره‌های فعال این رشته */}
      {acts.length > 0 && (
        <section className="pb-8">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <div className="grid gap-6 md:grid-cols-2">
              {acts.map((c, i) => <CourseCard key={c.id} course={c} delay={i * 90} />)}
            </div>
          </div>
        </section>
      )}

      {/* شاخه‌های تخصصی */}
      <section className="py-14 sm:py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <SectionHead
            overline="شاخه‌های تخصصی"
            title={`حوزه‌های تخصصی ${major.title}`}
            desc="شاخهٔ موردنظرت را انتخاب کن؛ دوره‌های فعال و شاخه‌های در حال توسعه به‌روشنی مشخص شده‌اند."
          />
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {major.cats.map((cat, i) => {
              const catCourses = courses.filter((c) => c.majorId === major.id && c.catId === cat.slug);
              return (
                <Reveal key={cat.id} delay={(i % 3) * 90} className="h-full">
                  <Link
                    to={`/courses/${major.id}/${cat.slug}`}
                    className="card-hover group flex h-full flex-col rounded-2xl border border-slate-800 bg-ink2/70 p-5 transition hover:border-turq/40"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-display text-xl leading-snug text-slate-100 transition group-hover:text-turq">{cat.title}</h3>
                      {catCourses.length > 0 ? <OpenBadge /> : <SoonBadge />}
                    </div>
                    <p className="mt-2 text-sm leading-7 text-slate-400">{cat.desc}</p>
                    <div className="mt-auto flex items-center justify-between gap-2 pt-4 text-xs">
                      {catCourses.length > 0 ? (
                        <span className="font-black text-saff">{fa(catCourses.length)} دورهٔ فعال</span>
                      ) : (
                        <span className="text-slate-500">دوره‌ها در حال آماده‌سازی‌اند</span>
                      )}
                      <IcArrow className="h-4 w-4 text-turq transition group-hover:-translate-x-1" />
                    </div>
                  </Link>
                </Reveal>
              );
            })}
          </div>
        </div>
      </section>
    </>
  );
}

/* ============================================================
   ۳) صفحهٔ شاخه — دوره‌های شاخه یا وضعیت به‌زودی
   ============================================================ */
export function CatPage() {
  const { majorId, catId } = useParams();
  const { courses, getMajor, getCat } = useStore();
  const major = getMajor(majorId);
  const cat = getCat(major, catId);
  if (!major || !cat) return <Missing msg="شاخه‌ای با این نشانی پیدا نشد!" />;

  const list = courses.filter((c) => c.majorId === major.id && c.catId === cat.slug);
  const otherCats = major.cats.filter((x) => x.slug !== cat.slug);

  return (
    <>
      <section className="dotgrid relative overflow-hidden pb-12 pt-28">
        <div className="pointer-events-none absolute -right-24 top-0 h-80 w-80 rounded-full bg-turq/8 blur-3xl" />
        <div className="relative mx-auto max-w-7xl px-4 sm:px-6">
          <Crumbs items={[
            { label: "دوره‌ها", to: "/courses" },
            { label: major.title, to: `/courses/${major.id}` },
            { label: cat.title },
          ]} />
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <h1 className="font-display text-4xl leading-tight text-slate-50 sm:text-5xl">{cat.title}</h1>
            {list.length > 0 ? <OpenBadge /> : <SoonBadge />}
          </div>
          <p className="mt-4 max-w-2xl leading-8 text-slate-400">{cat.desc}</p>
          <p className="mt-3 text-sm text-slate-500">
            رشته: <Link to={`/courses/${major.id}`} className="font-bold text-turq transition hover:text-teal-300">{major.title}</Link>
          </p>
        </div>
      </section>

      <section className="pb-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          {list.length > 0 ? (
            <div className="grid gap-6 md:grid-cols-2">
              {list.map((c, i) => <CourseCard key={c.id} course={c} delay={i * 90} />)}
            </div>
          ) : (
            <Reveal>
              <div className="rounded-2xl border border-dashed border-slate-700 bg-ink2/50 p-10 text-center sm:p-14">
                <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-slate-800 text-slate-400">
                  <IcClock className="h-8 w-8" />
                </span>
                <h3 className="mt-4 font-display text-2xl text-slate-100">دوره‌های این شاخه به‌زودی فعال می‌شوند</h3>
                <p className="mx-auto mt-2 max-w-md text-sm leading-7 text-slate-400">
                  ساختار این شاخه آماده است و دوره‌های تخصصی آن در حال طراحی‌اند. برای اطلاع از زمان شروع ثبت‌نام، از بخش ارتباط با ما پیام بده.
                </p>
                <div className="mt-6 flex flex-wrap justify-center gap-3">
                  <Link to="/contact" className="btn-turq">اطلاع از زمان شروع</Link>
                  <Link to={`/courses/${major.id}`} className="btn-ghost">سایر شاخه‌های {major.title}</Link>
                </div>
              </div>
            </Reveal>
          )}

          {/* سایر شاخه‌های همین رشته */}
          <div className="mt-12">
            <p className="mb-4 text-sm font-black text-slate-300">سایر شاخه‌های {major.title}</p>
            <div className="flex flex-wrap gap-2">
              {otherCats.map((x) => (
                <Link
                  key={x.id}
                  to={`/courses/${major.id}/${x.slug}`}
                  className="rounded-full border border-slate-700 bg-ink2/70 px-4 py-2 text-xs font-bold text-slate-300 transition hover:border-turq/50 hover:text-turq"
                >
                  {x.title}
                </Link>
              ))}
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

/* ============================================================
   ۴) صفحهٔ دوره — لندینگ حرفه‌ای دوره‌های فعال
   ============================================================ */
export function CoursePage() {
  const { majorId, catId, courseId } = useParams();
  const { courses, user, enroll, cancelEnrollment, addReview, myReviews, refreshReviews, refreshEnrollments, toast, getMajor, getCat } = useStore();
  const nav = useNavigate();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [reviews, setReviews] = useState<ReviewDto[]>([]);
  const [busy, setBusy] = useState(false);

  /* نظرات تأییدشدهٔ این دوره از سرور خوانده می‌شوند */
  useEffect(() => {
    if (!courseId) return;
    let alive = true;
    api<ReviewDto[]>(`courses/${courseId}/reviews?page=1&pageSize=50`)
      .then((list) => { if (alive) setReviews(Array.isArray(list) ? list : []); })
      .catch(() => { if (alive) setReviews([]); });
    return () => { alive = false; };
  }, [courseId]);

  /* وضعیت ثبت‌نام و وضعیت تأیید نظر خود کاربر ممکن است در پنل مدیریت تغییر کرده باشد */
  useEffect(() => {
    void refreshReviews();
    void refreshEnrollments();
  }, [courseId]); // eslint-disable-line react-hooks/exhaustive-deps

  const c = courses.find((x) => x.id === courseId);
  const enrolled = !!user && !!c && user.enrolled.includes(c.id);
  /* لینک ورود به کلاس در رومیت فقط برای ثبت‌نام‌شدهٔ فعال از سرور می‌آید (GET courses/:id/classroom) —
     هرگز از کاتالوگ عمومی. تا ثبت لینک، null می‌ماند و «به‌زودی» نمایش داده می‌شود.
     (هوک‌ها قبل از هر return زودهنگام صدا زده می‌شوند تا ترتیب آن‌ها ثابت بماند) */
  const classroom = useClassroom(c?.id, enrolled);

  /* اگر نشانی با جایگاه واقعی دوره فرق داشت، به نشانی درست هدایت کن */
  if (c && (c.majorId !== majorId || c.catId !== catId))
    return <Navigate to={coursePath(c)} replace />;

  const major = getMajor(c?.majorId);
  const cat = getCat(major, c?.catId);
  if (!c || !major || !cat) return <Missing msg="دوره‌ای با این نشانی پیدا نشد!" />;

  const r = { avg: c.ratingAvg, count: c.ratingCount };
  const myReview = user ? myReviews.find((x) => x.courseId === c.id) : undefined;
  const others = courses.filter((x) => x.id !== c.id);

  const onRegister = async () => {
    if (!user) { toast("برای ثبت‌نام اول وارد حساب شو.", "info"); nav("/login"); return; }
    if (enrolled) {
      // the link is stored server-side and validated http(s); safeUrl is the browser-side gate
      if (classroom.url) window.open(classroom.url, "_blank", "noopener");
      return;
    }
    if (c.price > 0) { nav(`/checkout?course=${encodeURIComponent(c.id)}`); return; } // پرداخت (فاز ۵)
    setBusy(true);
    const err = await enroll(c.id);
    if (err) { setBusy(false); toast(err, "err"); return; }
    // fresh enrolment → the classroom endpoint is allowed now; one link for the toast and the tab
    const link = await api<ClassroomDto>(`courses/${encodeURIComponent(c.id)}/classroom`).then((cl) => safeUrl(cl.url ?? "")).catch(() => null);
    setBusy(false);
    toast(
      link
        ? "ثبت‌نامت انجام شد! صفحهٔ کلاس در رومیت باز شد. 🎓"
        : "ثبت‌نامت ثبت شد و دوره به «دوره‌های من» اضافه شد. 🎓",
    );
    if (link) window.open(link, "_blank", "noopener");
  };

  const onCancel = async () => {
    setBusy(true);
    const err = await cancelEnrollment(c.id);
    setBusy(false);
    if (err) toast(err, "err");
  };

  const onReview = async () => {
    if (rating === 0) { toast("اول امتیاز ستاره‌ای بده.", "err"); return; }
    if (comment.trim().length < 5) { toast("نظرت را کمی کامل‌تر بنویس.", "err"); return; }
    setBusy(true);
    const err = await addReview(c.id, rating, comment.trim());
    setBusy(false);
    if (err) { toast(err, "err"); return; }
    toast("نظرت ثبت شد و پس از تأیید مدیریت نمایش داده می‌شود. 🙏");
    setRating(0); setComment("");
  };

  return (
    <>
      {/* ===== سربرگ دوره ===== */}
      <section className="dotgrid relative overflow-hidden pb-12 pt-28">
        <div className="pointer-events-none absolute -left-24 top-0 h-80 w-80 rounded-full bg-turq/8 blur-3xl" />
        <div className="pointer-events-none absolute -right-24 top-24 h-72 w-72 rounded-full bg-saff/8 blur-3xl" />
        <div className="relative mx-auto grid max-w-7xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-[minmax(0,1fr)_400px]">
          <Reveal className="min-w-0">
            <Crumbs items={[
              { label: "دوره‌ها", to: "/courses" },
              { label: major.title, to: `/courses/${major.id}` },
              { label: cat.title, to: `/courses/${major.id}/${cat.slug}` },
            ]} />
            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              <OpenBadge />
              <span className="rounded-full border border-slate-700 bg-ink2/80 px-3 py-1 text-[11px] font-bold text-slate-300">
                {major.title} / {cat.title}
              </span>
            </div>
            <h1 className="mt-4 font-display text-4xl leading-tight text-slate-50 sm:text-5xl">{c.title}</h1>
            <p className="mt-4 max-w-2xl leading-8 text-slate-300">{c.intro}</p>
            <div className="mt-6 flex flex-wrap gap-2.5">
              {[
                { ic: <IcClock className="h-4 w-4" />, t: `${fa(c.hours)} ساعت آموزش` },
                { ic: <IcCap className="h-4 w-4" />, t: c.certificate },
                { ic: <IcShield className="h-4 w-4" />, t: `ارائه: ${c.provider}` },
                { ic: <IcHeadset className="h-4 w-4" />, t: `برگزاری روی ${c.platform}` },
              ].map((x) => (
                <span key={x.t} className="flex items-center gap-2 rounded-xl border border-slate-800 bg-ink2/80 px-3.5 py-2.5 text-xs font-bold text-slate-300">
                  <span className="text-turq">{x.ic}</span>{x.t}
                </span>
              ))}
            </div>
          </Reveal>
          <Reveal delay={150} className="min-w-0">
            {c.art ? (
              <CourseArt variant={c.art} className="h-60 sm:h-64 lg:h-72" />
            ) : (
              <div className="dotgrid flex h-60 items-center justify-center rounded-2xl border border-slate-700/80 bg-ink2 sm:h-72">
                {(() => {
                  const Icon = MAJOR_ICONS[major.icon];
                  return <Icon className="h-20 w-20 text-turq/40" />;
                })()}
              </div>
            )}
          </Reveal>
        </div>
      </section>

      {/* ===== بدنهٔ دوره ===== */}
      <section className="pb-24">
        <div className="mx-auto grid max-w-7xl gap-8 px-4 sm:px-6 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="min-w-0 space-y-8">
            {/* محورهای آموزشی */}
            <Reveal>
              <div className="rounded-2xl border border-slate-800 bg-ink2/70 p-6 sm:p-8">
                <h2 className="font-display text-2xl text-slate-100">در این دوره چه می‌آموزید؟</h2>
                <ul className="mt-5 space-y-3.5">
                  {c.outcomes.map((o) => (
                    <li key={o} className="flex items-start gap-3 text-sm leading-7 text-slate-300">
                      <span className="mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-turq/12 text-turq">
                        <IcCheck className="h-3.5 w-3.5" />
                      </span>
                      {o}
                    </li>
                  ))}
                </ul>
              </div>
            </Reveal>

            {/* مخاطبان */}
            <Reveal delay={80}>
              <div className="rounded-2xl border border-slate-800 bg-ink2/70 p-6 sm:p-8">
                <h2 className="font-display text-2xl text-slate-100">این دوره برای چه کسانی مناسب است؟</h2>
                <div className="mt-5 grid gap-3 sm:grid-cols-2">
                  {c.audience.map((a) => (
                    <div key={a} className="flex items-start gap-3 rounded-xl bg-ink p-4 text-sm leading-7 text-slate-300">
                      <span className="mt-0.5 shrink-0 text-saff"><IcUsers className="h-4 w-4" /></span>
                      {a}
                    </div>
                  ))}
                </div>
              </div>
            </Reveal>

            {/* مدرس و ارائه‌دهنده */}
            <Reveal delay={140}>
              <div className="rounded-2xl border border-slate-800 bg-ink2/70 p-6 sm:p-8">
                <h2 className="font-display text-2xl text-slate-100">مدرس و ارائه‌دهندهٔ دوره</h2>
                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  <div className="flex items-start gap-4 rounded-xl bg-ink p-5">
                    <Avatar name={c.instructor} className="h-14 w-14 text-lg" />
                    <div>
                      <p className="font-black text-slate-100">{c.instructor}</p>
                      <p className="mt-1 text-sm font-bold text-saff">{c.instructorBio}</p>
                      <p className="mt-2 text-xs leading-6 text-slate-500">
                        مدرس این دوره از متخصصان صنعت خودرو است و تجربهٔ صنعتی خود را در قالب آموزش منتقل می‌کند.
                      </p>
                    </div>
                  </div>
                  <div className="rounded-xl bg-ink p-5">
                    <p className="flex items-center gap-2 text-sm font-black text-slate-100">
                      <IcShield className="h-5 w-5 text-turq" />{c.provider}
                    </p>
                    <p className="mt-2 text-sm leading-7 text-slate-400">
                      این دوره با ارائهٔ {c.provider} برگزار می‌شود و مدرک آن از ایران‌خودرو صادر می‌گردد؛ نشانه‌ای از کیفیت و اعتبار صنعتی محتوا.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <span className="rounded-full bg-turq/12 px-3 py-1 text-[11px] font-black text-turq">{c.certificate}</span>
                      <span className="rounded-full bg-saff/12 px-3 py-1 text-[11px] font-black text-saff">پلتفرم برگزاری: {c.platform}</span>
                    </div>
                  </div>
                </div>
              </div>
            </Reveal>

            {/* سایر دوره‌های فعال */}
            {others.length > 0 && (
              <Reveal delay={200}>
                <div className="rounded-2xl border border-slate-800 bg-ink2/70 p-6 sm:p-8">
                  <h2 className="font-display text-2xl text-slate-100">سایر دوره‌های فعال</h2>
                  <div className="mt-5 grid gap-4 sm:grid-cols-2">
                    {others.map((o) => {
                      const om = getMajor(o.majorId);
                      const oc = getCat(om, o.catId);
                      return (
                        <Link key={o.id} to={coursePath(o)} className="group flex min-w-0 items-center gap-4 rounded-xl border border-slate-800 bg-ink p-4 transition hover:border-turq/40">
                          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-turq/10 text-turq">
                            {o.art === "propulsion" ? <IcCog className="h-5 w-5" /> : <IcBolt className="h-5 w-5" />}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-black text-slate-100">{o.title}</p>
                            <p className="mt-0.5 text-[11px] text-slate-500">{om?.title} / {oc?.title}</p>
                          </div>
                          <IcArrow className="h-4 w-4 shrink-0 text-turq transition group-hover:-translate-x-1" />
                        </Link>
                      );
                    })}
                  </div>
                </div>
              </Reveal>
            )}

            {/* نظرسنجی دوره */}
            <Reveal delay={240}>
              <div id="survey" className={`rounded-2xl border p-6 sm:p-8 ${enrolled ? "border-turq/50 bg-turq/5" : "border-slate-800 bg-ink2/70"}`}>
                <h2 className="flex items-center gap-2 font-display text-2xl text-slate-100">
                  نظرسنجی دوره {!enrolled && <IcLock className="h-5 w-5 text-slate-500" />}
                </h2>
                {!enrolled && (
                  <p className="mt-3 flex items-start gap-2 rounded-lg bg-ink px-4 py-3 text-sm leading-7 text-slate-400">
                    <IcLock className="mt-1 h-4 w-4 shrink-0 text-saff" />
                    نظرسنجی فقط برای ثبت‌نام‌شدگان دوره فعال است؛ بعد از ثبت‌نام می‌توانی امتیاز و نظرت را بنویسی.
                  </p>
                )}
                {enrolled && (!myReview || myReview.status === "REJECTED") && (
                  <div className="mt-4 space-y-4">
                    <div>
                      <p className="mb-2 text-sm font-bold text-slate-300">این دوره چطور بود؟</p>
                      <Stars value={rating} onChange={setRating} size="w-8 h-8" />
                    </div>
                    <textarea
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      rows={4}
                      placeholder="کیفیت تدریس، محتوا و پشتیبانی را چطور دیدی؟"
                      className="inp resize-none"
                    />
                    {myReview?.status === "REJECTED" && (
                      <p className="rounded-lg bg-coral/10 px-3 py-2 text-xs leading-6 text-coral">
                        این نظر تأیید نشد{myReview.rejectReason ? ` (${myReview.rejectReason})` : ""}؛ آن را اصلاح و دوباره بفرست.
                      </p>
                    )}
                    <button onClick={onReview} disabled={busy} className="btn-turq disabled:cursor-not-allowed disabled:opacity-60">ثبت نظر و امتیاز</button>
                  </div>
                )}
                {enrolled && myReview && myReview.status !== "REJECTED" && (
                  <p className="mt-3 flex items-center gap-2 text-sm font-bold text-turq">
                    <IcCheck className="h-5 w-5" /> نظر تو ثبت شد — {myReview.status === "APPROVED" ? "منتشر شده است." : "در انتظار تأیید مدیریت است."}
                  </p>
                )}
                {reviews.length > 0 && (
                  <div className="mt-6 space-y-4 border-t border-slate-800 pt-5">
                    <p className="text-sm font-black text-slate-300">نظر شرکت‌کنندگان ({fa(reviews.length)})</p>
                    {reviews.map((rv) => (
                      <div key={rv.id} className="rounded-lg bg-ink p-4">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2.5">
                            <Avatar name={rv.userName} className="h-8 w-8 text-[10px]" />
                            <div>
                              <p className="text-sm font-black text-slate-200">{rv.userName}</p>
                            </div>
                          </div>
                          <Stars value={rv.rating} size="w-3.5 h-3.5" />
                        </div>
                        <p className="mt-2 text-sm leading-7 text-slate-400">{rv.comment}</p>
                      </div>
                    ))}
                  </div>
                )}
                {r.count === 0 && enrolled && (!myReview || myReview.status === "REJECTED") && (
                  <p className="mt-4 text-xs text-slate-500">اولین نفری باش که نظر می‌دهد؛ تجربهٔ تو برای بقیه ارزشمند است.</p>
                )}
              </div>
            </Reveal>
          </div>

          {/* ===== کارت ثبت‌نام ===== */}
          <div className="min-w-0 lg:sticky lg:top-24 lg:self-start">
            <Reveal delay={100}>
              <div className="rounded-2xl border border-saff/30 bg-ink2 p-6 shadow-xl shadow-black/30">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-display text-2xl text-slate-100">ثبت‌نام در دوره</p>
                  <OpenBadge />
                </div>

                <ul className="mt-5 space-y-3 border-t border-slate-800 pt-5 text-sm">
                  {[
                    /* قیمت فقط وقتی در پایگاه داده ثبت شده باشد نمایش داده می‌شود؛ ۰ = هنوز اعلام نشده («به‌زودی») و ثبت‌نام مستقیم */
                    { l: "هزینهٔ دوره", v: c.price > 0 ? money(c.price) : "به‌زودی", ic: <IcWallet className="h-4 w-4" />, soon: c.price <= 0 },
                    { l: "مدت دوره", v: `${fa(c.hours)} ساعت`, ic: <IcClock className="h-4 w-4" /> },
                    { l: "زمان شروع و برنامهٔ جلسات", v: "به‌زودی", ic: <IcCalendar className="h-4 w-4" />, soon: true },
                    { l: "مدرس", v: c.instructor, ic: <IcCap className="h-4 w-4" /> },
                    { l: "ارائه‌دهنده", v: c.provider, ic: <IcShield className="h-4 w-4" /> },
                    { l: "پلتفرم برگزاری", v: c.platform, ic: <IcHeadset className="h-4 w-4" /> },
                    { l: "مدرک", v: c.certificate, ic: <IcCheck className="h-4 w-4" /> },
                    { l: "وضعیت ثبت‌نام", v: "باز است", ic: <IcCheck className="h-4 w-4" />, open: true },
                  ].map((x) => (
                    <li key={x.l} className="flex items-start justify-between gap-3">
                      <span className="flex shrink-0 items-center gap-1.5 text-slate-500">{x.ic}{x.l}</span>
                      <span className={`text-left font-bold ${"soon" in x && x.soon ? "text-slate-500" : "open" in x && x.open ? "text-turq" : "text-slate-200"}`}>{x.v}</span>
                    </li>
                  ))}
                </ul>

                {enrolled ? (
                  <div className="mt-5 space-y-3">
                    {/* ورود به کلاس: لینک فقط برای ثبت‌نام‌شدهٔ فعال از سرور می‌آید؛ تا آن زمان «به‌زودی» */}
                    {classroom.url ? (
                      <a href={classroom.url} target="_blank" rel="noopener noreferrer" className="btn-turq w-full justify-center py-3 text-base">
                        ورود به کلاس در {c.platform}
                        <IcArrow className="h-5 w-5" />
                      </a>
                    ) : (
                      <div className="rounded-xl border border-turq/40 bg-turq/10 p-4 text-center">
                        <p className="flex items-center justify-center gap-2 font-black text-turq"><IcCheck className="h-5 w-5" /> ثبت‌نام شدی!</p>
                        <p className="mt-1.5 flex items-center justify-center gap-2 text-xs leading-6 text-slate-400">
                          {classroom.status === "loading"
                            ? "در حال بررسی لینک کلاس…"
                            : <>لینک ورود به کلاس در {c.platform}: <span className="font-black text-saff">به‌زودی</span></>}
                        </p>
                      </div>
                    )}
                    <Link to={`${coursePath(c)}/watch`} className="btn-turq w-full justify-center py-3 text-base">
                      ورود به درس‌های دوره
                      <IcArrow className="h-5 w-5" />
                    </Link>
                    <button onClick={onCancel} disabled={busy} className="mx-auto block cursor-pointer text-xs font-bold text-slate-400 transition hover:text-coral disabled:opacity-60">
                      لغو ثبت‌نام
                    </button>
                  </div>
                ) : (
                  <button onClick={onRegister} disabled={busy} className="btn-saff mt-5 w-full justify-center py-3 text-base disabled:cursor-not-allowed disabled:opacity-60">
                    {busy ? "در حال ثبت…" : c.price > 0 ? "پرداخت و ثبت‌نام" : "ثبت‌نام در دوره"}
                    <IcArrow className="h-5 w-5" />
                  </button>
                )}

                <p className="mt-3 text-center text-xs leading-6 text-slate-500">
                  ثبت‌نام نهایی و برگزاری دوره روی پلتفرم {c.platform} انجام می‌شود.
                  {!c.hasLink && " لینک ورود به کلاس: به‌زودی."}
                </p>
              </div>
            </Reveal>

            <Reveal delay={200}>
              <div className="mt-5 rounded-xl border border-slate-800 bg-ink2/70 p-5 text-sm leading-7 text-slate-400">
                <p className="font-black text-slate-200">🎓 مدرک معتبر ایران‌خودرو</p>
                پس از تکمیل دوره، مدرک معتبری از ایران‌خودرو دریافت می‌کنی؛ رزومهٔ مهندسی‌ات را از همین‌جا قوی کن.
              </div>
            </Reveal>
          </div>
        </div>
      </section>
    </>
  );
}
