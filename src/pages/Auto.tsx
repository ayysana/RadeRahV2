import { Link } from "react-router-dom";
import { useAutoTopics } from "../lib/auto";
import { coursePath } from "../lib/courses";
import { fa } from "../lib/data";
import {
  IcArrow, IcCar, IcClock, OpenBadge, Reveal, SectionHead, SoonBadge,
} from "../lib/ui";

/* ============================================================
   دوره‌های تخصصی خودرو — حوزه‌های آموزشی
   حوزه‌ها از پایگاه داده می‌آیند (پنل مدیریت). هر حوزه تا وقتی به یک دورهٔ فعال وصل نشود
   «به‌زودی» است؛ با اتصال دوره، کارت همان به صفحهٔ دوره و ثبت‌نام می‌رود.
   ============================================================ */
export default function Auto() {
  const topics = useAutoTopics();
  const liveCount = topics.filter((t) => t.course).length;
  return (
    <>
      {/* ===== سربرگ ===== */}
      <section className="dotgrid relative overflow-hidden pb-12 pt-28">
        <div className="pointer-events-none absolute -right-24 top-0 h-80 w-80 rounded-full bg-saff/8 blur-3xl" />
        <div className="pointer-events-none absolute -left-24 top-24 h-72 w-72 rounded-full bg-turq/8 blur-3xl" />
        <div className="relative mx-auto max-w-7xl px-4 sm:px-6">
          <Reveal>
            <p className="mb-2 flex items-center gap-2 text-sm font-bold text-saff">
              <span className="inline-block h-px w-8 bg-saff" /> دوره‌های تخصصی خودرو
            </p>
            <h1 className="max-w-2xl font-display text-4xl leading-tight text-slate-50 sm:text-5xl">
              آموزش تخصصی، <span className="text-turq">از موتور تا خودروهای برقی</span>
            </h1>
            <p className="mt-4 max-w-2xl leading-8 text-slate-400">
              صنعت خودرو، میدان تلاقی مهندسی برق، مکانیک و کامپیوتر است. {fa(topics.length)} حوزهٔ تخصصی زیر در برنامهٔ آموزشی
              رَدِ راه قرار دارند{liveCount > 0 ? ` و ${fa(liveCount)} دورهٔ آن‌ها ثبت‌نام باز دارد` : "؛ دوره‌های هر حوزه به‌تدریج فعال می‌شود و تا آن زمان با «به‌زودی» مشخص است"}.
            </p>
          </Reveal>
        </div>
      </section>

      {/* ===== حوزه‌های آینده ===== */}
      <section className="py-14 sm:py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <SectionHead
            overline="حوزه‌های تخصصی"
            title="حوزه‌های تخصصی آموزش خودرو"
            desc="این حوزه‌ها در نقشهٔ راه آموزشی رَدِ راه قرار دارند؛ حوزه‌های دارای دورهٔ فعال به صفحهٔ همان دوره می‌روند و بقیه با «به‌زودی» مشخص‌اند."
          />
          {topics.length === 0 ? (
            <Reveal>
              <div className="rounded-2xl border border-dashed border-slate-700 bg-ink2/50 p-10 text-center sm:p-14">
                <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-slate-800 text-slate-400">
                  <IcCar className="h-8 w-8" />
                </span>
                <h3 className="mt-4 font-display text-2xl text-slate-100">حوزه‌های این بخش به‌زودی معرفی می‌شوند</h3>
                <p className="mx-auto mt-2 max-w-md text-sm leading-7 text-slate-400">
                  نقشهٔ آموزشی خودرو در حال آماده‌سازی است؛ دوره‌های فعال رَدِ راه از بخش دوره‌های تخصصی در دسترس‌اند.
                </p>
                <Link to="/courses" className="btn-turq mt-6">دیدن دوره‌های فعال</Link>
              </div>
            </Reveal>
          ) : (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {topics.map((t, i) => {
              const live = !!t.course;
              const body = (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <span className={`flex h-12 w-12 items-center justify-center rounded-xl ${live ? "bg-saff/12 text-saff" : "bg-slate-800/70 text-slate-400"}`}>
                      <IcCar className="h-6 w-6" />
                    </span>
                    {live ? <OpenBadge /> : <SoonBadge />}
                  </div>
                  <h3 className="mt-4 font-display text-xl text-slate-200">{t.title}</h3>
                  <p className="mt-2 text-sm leading-7 text-slate-400">{t.desc}</p>
                  {live && t.course && (
                    <Link
                      to={coursePath(t.course)}
                      className="mt-3 block truncate text-sm font-black text-saff transition hover:text-amber-300"
                    >
                      دوره: {t.course.title}
                    </Link>
                  )}
                  <p className="mt-auto flex items-center gap-1.5 border-t border-slate-800 pt-4 text-xs text-slate-600">
                    <IcClock className="h-3.5 w-3.5" />
                    {live ? "ثبت‌نام باز است" : "زمان‌بندی شروع: به‌زودی"}
                  </p>
                </>
              );
              return (
                <Reveal key={t.id} delay={(i % 3) * 90} className="h-full">
                  {live && t.course ? (
                    <Link to={coursePath(t.course)} className="card-hover flex h-full flex-col rounded-2xl border border-slate-800 bg-ink2/70 p-5 transition hover:border-saff/50">
                      {body}
                    </Link>
                  ) : (
                    <div className="card-hover flex h-full flex-col rounded-2xl border border-slate-800 bg-ink2/70 p-5">
                      {body}
                    </div>
                  )}
                </Reveal>
              );
            })}
          </div>
          )}

          <Reveal delay={150}>
            <div className="mt-10 rounded-2xl border border-slate-800 bg-ink2/50 p-6 text-center sm:p-8">
              <p className="font-display text-2xl text-slate-100">کدام حوزه را زودتر می‌خواهی؟</p>
              <p className="mx-auto mt-2 max-w-lg text-sm leading-7 text-slate-400">
                برنامهٔ فعال‌سازی دوره‌ها بر اساس نیاز کاربران اولویت‌بندی می‌شود؛ اگر به حوزه‌ای علاقه داری، از طریق ارتباط با ما به ما بگو.
              </p>
              <Link to="/contact" className="btn-turq mt-5">
                اعلام اولویت آموزشی
                <IcArrow className="h-4 w-4" />
              </Link>
            </div>
          </Reveal>
        </div>
      </section>
    </>
  );
}
