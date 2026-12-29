import { Link } from "react-router-dom";
import { AUTO_TOPICS, coursePath } from "../lib/courses";
import { fa } from "../lib/data";
import { useStore } from "../lib/store";
import {
  IcArrow, IcCar, IcClock, OpenBadge, Reveal, SectionHead, SoonBadge,
} from "../lib/ui";

/* ============================================================
   دوره‌های تخصصی خودرو — حوزه‌های آموزشی آینده
   فقط حوزه‌ها معرفی می‌شوند؛ ثبت‌نامی فعال نیست و به‌زودی مشخص شده‌اند.
   ============================================================ */
export default function Auto() {
  const { state } = useStore();
  const active = state.courses; /* دوره‌های فعال فعلی — هر دو در حوزهٔ خودرو هستند */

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
              صنعت خودرو، میدان تلاقی مهندسی برق، مکانیک و کامپیوتر است. حوزه‌های تخصصی زیر در برنامهٔ آموزشی
              رَدِ راه قرار دارند و دوره‌های آن‌ها به‌تدریج فعال می‌شود؛ فعلاً هیچ‌کدام ثبت‌نام باز ندارد.
            </p>
          </Reveal>
        </div>
      </section>

      {/* ===== دوره‌های فعال فعلی (هر دو در حوزهٔ خودرو) ===== */}
      {active.length > 0 && (
        <section className="pb-6">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <div className="rounded-2xl border border-saff/25 bg-ink2/60 p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="flex items-center gap-2 text-sm font-black text-slate-200">
                  <IcCar className="h-5 w-5 text-saff" />
                  همین حالا ثبت‌نام فعال است
                </p>
                <OpenBadge />
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {active.map((c) => (
                  <Link
                    key={c.id}
                    to={coursePath(c)}
                    className="group flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-ink p-4 transition hover:border-saff/50"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-black text-slate-100">{c.title}</p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {fa(c.hours)} ساعت · {c.instructor} · {c.provider}
                      </p>
                    </div>
                    <IcArrow className="h-4 w-4 shrink-0 text-saff transition group-hover:-translate-x-1" />
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* ===== حوزه‌های آینده ===== */}
      <section className="py-14 sm:py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <SectionHead
            overline="در مسیر توسعه"
            title="حوزه‌های تخصصی آموزش خودرو"
            desc="این حوزه‌ها در نقشهٔ راه آموزشی رَدِ راه قرار دارند؛ با فعال شدن هر دوره، ثبت‌نام آن از همین صفحه اعلام می‌شود."
          />
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {AUTO_TOPICS.map((t, i) => (
              <Reveal key={t.id} delay={(i % 3) * 90} className="h-full">
                <div className="card-hover flex h-full flex-col rounded-2xl border border-slate-800 bg-ink2/70 p-5">
                  <div className="flex items-start justify-between gap-2">
                    <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-800/70 text-slate-400">
                      <IcCar className="h-6 w-6" />
                    </span>
                    <SoonBadge />
                  </div>
                  <h3 className="mt-4 font-display text-xl text-slate-200">{t.title}</h3>
                  <p className="mt-2 text-sm leading-7 text-slate-400">{t.desc}</p>
                  <p className="mt-auto flex items-center gap-1.5 border-t border-slate-800 pt-4 text-xs text-slate-600">
                    <IcClock className="h-3.5 w-3.5" />
                    زمان‌بندی شروع: به‌زودی اعلام می‌شود
                  </p>
                </div>
              </Reveal>
            ))}
          </div>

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
