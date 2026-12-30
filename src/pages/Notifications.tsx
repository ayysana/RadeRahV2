import { useCallback, useEffect, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import type { NotificationDto } from "@raderah/shared";
import { fa } from "../lib/data";
import { useStore } from "../lib/store";
import { NOTIFICATION_LABEL, NOTIFICATION_TONE, markAllRead, markRead, myNotifications } from "../lib/notifications";
import { Crumbs, IcArrow, IcCheck, Reveal } from "../lib/ui";

type Load = "loading" | "ready" | "error";

/** the learner's notifications: unread ones first, a row turns read on open, "read all" in one go */
export default function Notifications() {
  const { user, ready, unread, refreshUnread } = useStore();
  const nav = useNavigate();
  const [rows, setRows] = useState<NotificationDto[]>([]);
  const [state, setState] = useState<Load>("loading");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const res = await myNotifications(page, unreadOnly);
      setRows(res.items);
      setTotal(res.meta.total);
      setTotalPages(res.meta.totalPages);
      setState("ready");
    } catch {
      setState("error");
    }
  }, [page, unreadOnly]);

  useEffect(() => {
    if (ready && user) void load();
  }, [ready, user, load]);

  if (!ready) return null;
  if (!user) return <Navigate to="/login" replace />;

  const open = async (n: NotificationDto) => {
    if (!n.readAt) {
      // marking is best effort; the destination still opens if it fails
      void markRead(n.id)
        .then(() => refreshUnread())
        .catch(() => undefined);
    }
    nav(n.link || "/dashboard");
  };

  const readAll = async () => {
    setBusy(true);
    try {
      await markAllRead();
    } catch {
      /* the list below is reloaded either way: what is shown is what really happened */
    }
    await refreshUnread();
    await load();
    setBusy(false);
  };

  return (
    <section className="dotgrid pb-24 pt-28">
      <div className="mx-auto max-w-3xl px-4 sm:px-6">
        <Reveal>
          <Crumbs items={[{ label: "داشبورد", to: "/dashboard" }, { label: "اعلان‌ها" }]} />
          <h1 className="mt-4 font-display text-3xl text-slate-50">اعلان‌ها</h1>
          <p className="mt-3 text-sm leading-7 text-slate-400">
            پرداخت‌ها، سفارش‌ها، تصمیم دربارهٔ نظرها و اطلاعیه‌های تیم اینجا می‌آید.
            {unread > 0 && <> الان <span className="font-black text-saff">{fa(unread)}</span> مورد خوانده‌نشده داری.</>}
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <button onClick={() => nav("/dashboard")} className="btn-ghost">بازگشت به داشبورد <IcArrow className="h-4 w-4" /></button>
            <button onClick={readAll} disabled={busy || unread === 0} className="btn-turq disabled:opacity-40">
              <IcCheck className="h-4 w-4" /> خواندن همه
            </button>
          </div>
        </Reveal>

        <Reveal delay={80}>
          <div className="mt-8 flex gap-2">
            {([false, true] as const).map((u) => (
              <button
                key={String(u)}
                onClick={() => { setUnreadOnly(u); setPage(1); }}
                className={`cursor-pointer rounded-lg px-3.5 py-1.5 text-sm font-bold transition ${unreadOnly === u ? "bg-turq/12 text-turq" : "text-slate-400 hover:bg-slate-800 hover:text-slate-100"}`}
                aria-pressed={unreadOnly === u}
              >
                {u ? `خوانده‌نشده${unread ? ` (${fa(unread)})` : ""}` : "همه"}
              </button>
            ))}
          </div>

          <div className="mt-3 space-y-3">
            {state === "loading" && <p className="text-sm text-slate-500">در حال بارگذاری…</p>}
            {state === "error" && (
              <p className="rounded-xl border border-coral/30 bg-ink2/70 p-6 text-sm text-coral">
                بارگذاری اعلان‌ها ممکن نشد؛ بعداً دوباره تلاش کن.
              </p>
            )}
            {state === "ready" && rows.length === 0 && (
              <p className="rounded-xl border border-dashed border-slate-700 p-10 text-center text-sm text-slate-500">
                {unreadOnly ? "همهٔ اعلان‌ها را خوانده‌ای." : "هنوز اعلانی نداری."}
              </p>
            )}
            {state === "ready" && rows.map((n) => (
              <article
                key={n.id}
                className={`flex flex-wrap items-start justify-between gap-3 rounded-xl border bg-ink2/70 p-5 transition ${n.readAt ? "border-slate-800" : "border-turq/40"}`}
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <span className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[10px] font-black ${NOTIFICATION_TONE[n.kind]}`}>
                    {NOTIFICATION_LABEL[n.kind]}
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-sm font-black text-slate-100">{n.title}</h2>
                    <p className="mt-1 text-sm leading-7 text-slate-400">{n.body}</p>
                    <p className="mt-2 text-[11px] text-slate-500">{new Intl.DateTimeFormat("fa-IR", { dateStyle: "medium", timeStyle: "short" }).format(Date.parse(n.createdAt))}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {!n.readAt && <span className="h-2 w-2 rounded-full bg-turq" aria-label="خوانده‌نشده" />}
                  <button onClick={() => open(n)} className="btn-ghost px-3 py-1.5 text-xs">باز کردن</button>
                </div>
              </article>
            ))}

            {totalPages > 1 && (
              <div className="flex items-center justify-between gap-2 border-t border-slate-800 px-4 py-3 text-xs text-slate-400">
                <span>صفحهٔ {fa(page)} از {fa(totalPages)} · {fa(total)} مورد</span>
                <div className="flex gap-2">
                  <button onClick={() => setPage(Math.max(1, page - 1))} disabled={page <= 1} className="btn-ghost px-2 py-1 text-xs disabled:opacity-40">قبلی</button>
                  <button onClick={() => setPage(Math.min(totalPages, page + 1))} disabled={page >= totalPages} className="btn-ghost px-2 py-1 text-xs disabled:opacity-40">بعدی</button>
                </div>
              </div>
            )}
          </div>
        </Reveal>
      </div>
    </section>
  );
}
