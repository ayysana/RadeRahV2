import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import type { CourseItemKind, LessonsDto } from "@raderah/shared";
import { safeUrl } from "../lib/safeUrl";
import { fa } from "../lib/data";
import { ApiError, api } from "../lib/api";
import { createPlayer, type SpotPlayerHandle } from "../lib/spotplayer";
import { coursePath } from "../lib/courses";
import { useStore } from "../lib/store";
import { Crumbs, IcArrow, IcCheck, IcChev, IcDownload, IcFilm, IcLock, IcPlay, OpenBadge, Reveal } from "../lib/ui";

type Item = LessonsDto["items"][number];
type PlayerState = "idle" | "connecting" | "playing" | "failed" | "blocked";

/** progress heartbeat while a lesson is open (must stay well below the server's 60 s presence gap) */
const HEARTBEAT_MS = 15_000;
/** the player never settles when its cookie sync fails — show an honest error instead of waiting forever */
const OPEN_TIMEOUT_MS = 15_000;
const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("player open timeout")), ms);
    p.then(
      (v) => { clearTimeout(t); resolve(v); },
      (e: unknown) => { clearTimeout(t); reject(e); },
    );
  });
const MINUTES = (sec: number) => `${fa(Math.max(1, Math.round(sec / 60)))} دقیقه`;

const KIND_LABEL: Record<CourseItemKind, string> = { VIDEO: "ویدئو", SESSION: "جلسه", FILE: "فایل", QUIZ: "آزمون" };
const LICENCE_LABEL: Record<NonNullable<LessonsDto["licence"]>["status"], string> = {
  PENDING: "در حال صدور مجوز پخش…",
  FAILED: "صدور مجوز پخش ممکن نشد",
  REVOKED: "دسترسی پخش این دوره مسدود شده است",
  ACTIVE: "",
};

/**
 * Learner page: lessons of one enrolled course with the SpotPlayer web player.
 * Progress is a heartbeat: the server only credits time while this page keeps reporting.
 */
export default function Watch() {
  const { majorId, catId, courseId } = useParams();
  const { courses, user, ready, getMajor, getCat, refreshEnrollments } = useStore();
  const nav = useNavigate();
  const [data, setData] = useState<LessonsDto | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "forbidden" | "notfound" | "error">("loading");
  const [message, setMessage] = useState("");
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [player, setPlayer] = useState<PlayerState>("idle");
  const hostRef = useRef<HTMLDivElement | null>(null);

  const course = courses.find((c) => c.id === courseId);
  const major = getMajor(course?.majorId ?? majorId);
  const cat = getCat(major, course?.catId ?? catId);

  const load = useCallback(async () => {
    if (!courseId) return;
    setStatus("loading");
    try {
      setData(await api<LessonsDto>(`me/courses/${courseId}/lessons`));
      setStatus("ready");
    } catch (e) {
      const err = e as ApiError;
      setMessage(err.message);
      setStatus(err.code === "FORBIDDEN" ? "forbidden" : err.code === "NOT_FOUND" ? "notfound" : "error");
    }
  }, [courseId]);

  useEffect(() => {
    void load();
  }, [load]);

  const items = data?.items ?? [];
  const current: Item | undefined = items.find((i) => i.id === currentId) ?? items[0];
  const licence = data?.licence;
  const completedCount = items.filter((i) => i.completed).length;
  const isHostedVideo = (i?: Item) => !!i && i.kind === "VIDEO" && !!i.spotItemId;

  /* ---------- پخش‌کنندهٔ اسپات‌پلیر ---------- */
  useEffect(() => {
    const canPlay = isHostedVideo(current) && licence?.status === "ACTIVE" && licence.key;
    if (!canPlay || !hostRef.current) {
      setPlayer(isHostedVideo(current) && licence && licence.status !== "ACTIVE" ? "blocked" : "idle");
      return;
    }
    let cancelled = false;
    let handle: SpotPlayerHandle | null = null;
    setPlayer("connecting");
    createPlayer(hostRef.current)
      .then(async (sp) => {
        handle = sp;
        if (cancelled) { void Promise.resolve(sp.Hide()).catch(() => undefined); return; }
        // the real player does not always return promises: normalise before racing the timeout
        await withTimeout(
          Promise.resolve(
            sp.Open(licence.key!, licence.courseIds.length === 1 ? licence.courseIds[0] : undefined, current!.spotItemId!),
          ),
          OPEN_TIMEOUT_MS,
        );
        if (!cancelled) setPlayer("playing");
      })
      .catch(() => {
        if (!cancelled) setPlayer("failed");
      });
    return () => {
      cancelled = true;
      void Promise.resolve(handle?.Hide()).catch(() => undefined);
    };
  }, [current?.id, licence?.status, licence?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- ضربان پیشرفت ---------- */
  useEffect(() => {
    // only a hosted video that is actually playing earns presence time
    if (!data || !current || status !== "ready" || !isHostedVideo(current) || licence?.status !== "ACTIVE") return;
    const itemId = current.id;
    const timed = current.durationSec > 0;
    const startMax = current.maxPositionSec;
    const startedAt = Date.now();
    let active = true;
    const report = async () => {
      if (document.visibilityState !== "visible") return; // the server's gap cap handles the pause
      const claimed = timed ? Math.min(current!.durationSec, startMax + (Date.now() - startedAt) / 1000) : 0;
      try {
        const res = await api<{ progressPct: number; itemCompleted: boolean }>(`me/items/${itemId}/progress`, {
          method: "PUT",
          body: { positionSec: Math.floor(claimed) },
        });
        if (!active) return;
        setData((d) =>
          d
            ? {
                ...d,
                enrollment: { ...d.enrollment, progressPct: res.progressPct },
                items: d.items.map((i) =>
                  i.id === itemId ? { ...i, completed: res.itemCompleted || i.completed, maxPositionSec: Math.max(i.maxPositionSec, Math.floor(claimed)) } : i,
                ),
              }
            : d,
        );
      } catch {
        /* heartbeat failure is not fatal: the next tick retries */
      }
    };
    void report(); // opening the lesson starts the presence clock
    const timer = setInterval(() => void report(), HEARTBEAT_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [data?.enrollment.id, current?.id, status]);

  /* تا نشست اولیه بررسی شود تصمیم نمی‌گیریم */
  if (!ready) return null;
  if (!user) return <Navigate to="/login" replace />;

  const finishEnrolmentSync = () => void refreshEnrollments();

  /* ---------- UI ---------- */
  const openLesson = (i: Item) => {
    setCurrentId(i.id);
    // only a navigable address is ever opened (never `javascript:` or `data:` from stored content)
    const url = i.kind !== "VIDEO" ? safeUrl(i.externalUrl) : undefined;
    if (url) window.open(url, "_blank", "noopener,noreferrer");
  };

  const progress = data?.enrollment.progressPct ?? 0;

  return (
    <>
      {/* ===== سربرگ درس‌ها ===== */}
      <section className="dotgrid relative overflow-hidden pb-10 pt-28">
        <div className="pointer-events-none absolute -left-24 top-0 h-80 w-80 rounded-full bg-turq/8 blur-3xl" />
        <div className="relative mx-auto max-w-7xl px-4 sm:px-6">
          <Reveal>
            {major && cat && course ? (
              <Crumbs
                items={[
                  { label: "دوره‌ها", to: "/courses" },
                  { label: major.title, to: `/courses/${major.id}` },
                  { label: cat.title, to: `/courses/${major.id}/${cat.slug}` },
                  { label: course.title, to: coursePath(course) },
                  { label: "درس‌ها" },
                ]}
              />
            ) : (
              <Crumbs items={[{ label: "داشبورد", to: "/dashboard" }, { label: "درس‌ها" }]} />
            )}
            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              <OpenBadge />
              <span className="rounded-full border border-slate-700 bg-ink2/80 px-3 py-1 text-[11px] font-bold text-slate-300">پیشرفت: {fa(progress)}٪</span>
            </div>
            <h1 className="mt-4 font-display text-3xl leading-tight text-slate-50 sm:text-4xl">
              درس‌های {data?.course.title ?? course?.title ?? ""}
            </h1>
            {data && (
              <p className="mt-3 text-sm leading-7 text-slate-400">
                {fa(completedCount)} از {fa(items.length)} درس کامل شده · {data.enrollment.status === "COMPLETED" ? "دوره را به پایان رسانده‌ای 🎓" : "هر وقت بخواهی از همین‌جا ادامه بده."}
              </p>
            )}
          </Reveal>
        </div>
      </section>

      {/* ===== بدنه ===== */}
      <section className="pb-24">
        <div className="mx-auto grid max-w-7xl gap-8 px-4 sm:px-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0 space-y-6">
            {status === "loading" && <p className="rounded-2xl border border-slate-800 bg-ink2/70 p-10 text-center text-sm text-slate-500">در حال بارگذاری درس‌ها…</p>}
            {(status === "forbidden" || status === "notfound" || status === "error") && (
              <div className="rounded-2xl border border-saff/30 bg-ink2/70 p-8 text-center">
                <p className="font-display text-xl text-slate-100">دسترسی به درس‌ها ممکن نیست</p>
                <p className="mt-2 text-sm leading-7 text-slate-400">{message}</p>
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  {course && <Link to={coursePath(course)} className="btn-saff">صفحهٔ دوره</Link>}
                  <button onClick={() => void load()} className="btn-ghost">تلاش دوباره</button>
                </div>
              </div>
            )}

            {status === "ready" && data && (
              <>
                {/* پخش‌کننده / فایل */}
                <Reveal>
                  <div className="rounded-2xl border border-slate-800 bg-ink2/70 p-3 sm:p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="min-w-0 truncate font-display text-lg text-slate-100">{current?.title ?? "درسی انتخاب نشده"}</h2>
                      {current && (
                        <span className="flex shrink-0 items-center gap-2 text-[11px] font-bold text-slate-500">
                          <IcFilm className="h-4 w-4" /> {KIND_LABEL[current.kind]}
                          {current.durationSec > 0 ? ` · ${MINUTES(current.durationSec)}` : ""}
                          {current.completed ? <IcCheck className="h-4 w-4 text-turq" /> : null}
                        </span>
                      )}
                    </div>
                    {current ? (
                      isHostedVideo(current) ? (
                        <>
                          <div ref={hostRef} className="mt-3 aspect-video w-full overflow-hidden rounded-xl border border-slate-800 bg-ink" aria-label="پخش‌کنندهٔ ویدئو" />
                          {player === "connecting" && <StatusLine>در حال اتصال به پخش‌کننده…</StatusLine>}
                          {player === "failed" && (
                            <StatusLine>
                              پخش این درس ممکن نشد. اتصال اینترنتت را بررسی کن و صفحه را دوباره باز کن؛ اگر مشکل ادامه داشت با پشتیبانی تماس بگیر.
                            </StatusLine>
                          )}
                          {player === "blocked" && <StatusLine>{LICENCE_LABEL[licence?.status ?? "PENDING"]}</StatusLine>}
                          {licence?.status === "FAILED" && (
                            <button onClick={() => void load()} className="btn-ghost mt-3">
                              تلاش دوباره برای صدور مجوز
                            </button>
                          )}
                        </>
                      ) : (
                        <div className="mt-3 flex flex-col items-center gap-4 rounded-xl border border-slate-800 bg-ink p-10 text-center">
                          {current.externalUrl ? (
                            <>
                              <a href={safeUrl(current.externalUrl)} target="_blank" rel="noreferrer" className="btn-turq">
                                <IcDownload className="h-5 w-5" /> باز کردن {KIND_LABEL[current.kind]}
                              </a>
                              {!current.completed && (
                                <button
                                  onClick={() => {
                                    void api(`me/items/${current.id}/progress`, { method: "PUT", body: { positionSec: 0 } }).then(() => {
                                      void load();
                                      finishEnrolmentSync();
                                    });
                                  }}
                                  className="btn-ghost"
                                >
                                  <IcCheck className="h-4 w-4" /> بازش کردم — به‌عنوان کامل‌شده علامت بزن
                                </button>
                              )}
                            </>
                          ) : (
                            <p className="text-sm leading-7 text-slate-500">این درس هنوز محتوایی ندارد.</p>
                          )}
                          {current.completed && <p className="text-xs font-bold text-turq">کامل شده</p>}
                        </div>
                      )
                    ) : null}
                  </div>
                </Reveal>

                {/* فهرست درس‌ها */}
                <Reveal delay={80}>
                  <div className="rounded-2xl border border-slate-800 bg-ink2/70 p-4 sm:p-5">
                    <h3 className="font-display text-lg text-slate-100">فهرست درس‌ها</h3>
                    {items.length === 0 && <p className="mt-4 rounded-lg bg-ink p-5 text-sm leading-7 text-slate-500">هنوز درسی برای این دوره منتشر نشده است.</p>}
                    <ol className="mt-3 space-y-2">
                      {items.map((i, idx) => {
                        const active = i.id === current?.id;
                        return (
                          <li key={i.id}>
                            <button
                              onClick={() => openLesson(i)}
                              className={`flex w-full cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-right transition ${
                                active ? "border-turq/60 bg-turq/10" : "border-slate-800 bg-ink hover:border-slate-600"
                              }`}
                            >
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-ink text-xs font-black text-slate-400">
                                {i.completed ? <IcCheck className="h-4 w-4 text-turq" /> : fa(idx + 1)}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className={`block truncate text-sm ${active ? "font-black text-turq" : "font-bold text-slate-200"}`}>{i.title}</span>
                                <span className="block text-[11px] text-slate-500">
                                  {KIND_LABEL[i.kind]}
                                  {i.durationSec > 0 ? ` · ${MINUTES(i.durationSec)}` : ""}
                                  {i.completed ? " · کامل شده" : i.maxPositionSec > 0 ? ` · ${fa(Math.min(100, Math.floor((100 * i.maxPositionSec) / i.durationSec)))}٪ دیده شده` : ""}
                                </span>
                              </span>
                              {isHostedVideo(i) && <IcPlay className="h-4 w-4 shrink-0 text-slate-500" />}
                              {i.kind !== "VIDEO" && <IcChev className="h-4 w-4 shrink-0 -rotate-90 text-slate-500" />}
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  </div>
                </Reveal>
              </>
            )}
          </div>

          {/* سایدبار */}
          <div className="space-y-5">
            <Reveal delay={120}>
              <div className="rounded-2xl border border-slate-800 bg-ink2/70 p-5">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-bold text-slate-400">پیشرفت دوره</p>
                  <p className="font-display text-xl text-turq">{fa(progress)}٪</p>
                </div>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-ink">
                  <div className="h-full rounded-full bg-turq transition-all" style={{ width: `${progress}%` }} />
                </div>
                <p className="mt-3 text-xs leading-6 text-slate-500">
                  زمانی که این صفحه باز و فعال باشد به‌عنوان «دیده‌شده» حساب می‌شود؛ اگر صفحه را ببندی زمانی اضافه نمی‌شود.
                </p>
              </div>
            </Reveal>
            <Reveal delay={160}>
              <div className="rounded-2xl border border-slate-800 bg-ink2/70 p-5 text-sm leading-7 text-slate-400">
                <p className="flex items-center gap-2 font-black text-slate-200"><IcLock className="h-4 w-4 text-saff" /> امنیت پخش</p>
                ویدئوها با شمارهٔ موبایل تو واترمارک می‌شوند و فقط از همین حساب قابل پخش‌اند؛ لطفاً کلید یا پیوند پخش را با کسی به اشتراک نگذار.
              </div>
            </Reveal>
            <Reveal delay={200}>
              <div className="flex flex-col gap-2">
                {course && <Link to={coursePath(course)} className="btn-ghost justify-center">صفحهٔ دوره</Link>}
                <Link to="/dashboard" className="btn-ghost justify-center">داشبورد</Link>
                <button onClick={() => nav(-1)} className="btn-ghost justify-center">
                  بازگشت <IcArrow className="h-4 w-4" />
                </button>
              </div>
            </Reveal>
          </div>
        </div>
      </section>
    </>
  );
}

const StatusLine = ({ children }: { children: React.ReactNode }) => (
  <p className="mt-3 flex items-start gap-2 rounded-lg bg-ink px-4 py-3 text-sm leading-7 text-slate-400">{children}</p>
);
