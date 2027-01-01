import { useCallback, useEffect, useState, type ReactNode } from "react";
import type {
  AdminNotificationDto,
  AdminStatsDto,
  BroadcastInput,
  ContactMessageDto,
  ContactStatus,
  MailLogDto,
  MailStatus,
  NotificationKind,
  SettingItemDto,
  SpotLicenceDto,
} from "@raderah/shared";
import {
  CONTACT_STATUS_LABEL,
  MAIL_STATUS_LABEL,
  MAIL_STATUS_TONE,
  NOTIFICATION_LABEL,
  NOTIFICATION_TONE,
  adminNotifications,
  broadcast,
  contactMessages,
  mailLog,
  setContactStatus,
} from "../../lib/notifications";
import { relTime } from "../../lib/notifications";
import { fa, jDate, money } from "../../lib/data";
import { api, apiPaged, ApiError } from "../../lib/api";
import { gatewayLabel, ORDER_LABEL, PAYMENT_LABEL, paymentTitle } from "../../lib/billing";
import { Modal, Stars } from "../../lib/ui";

/* ───────────── shared bits ───────────── */

export type Toast = (msg: string, kind?: "ok" | "err" | "info") => void;

/** one paged admin list: loads on mount / on filter change, exposes reload */
function usePaged<T>(path: string, query: Record<string, string | number | undefined>) {
  const [items, setItems] = useState<T[]>([]);
  const [meta, setMeta] = useState<{ total: number; totalPages: number; page: number } | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error" | "forbidden">("loading");
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const key = JSON.stringify(query);

  const load = useCallback(async () => {
    setStatus("loading");
    try {
      const res = await apiPaged<T>(path, { query: { ...query, page, pageSize: 20 } });
      setItems(res.items);
      setMeta(res.meta);
      setStatus("ready");
    } catch (e) {
      const err = e as ApiError;
      setStatus(err.code === "FORBIDDEN" ? "forbidden" : "error");
      setError(err.message ?? "");
    }
    // the query object is rebuilt by the caller; its JSON is the identity we track
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, key, page]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    setPage(1);
  }, [key]);

  return { items, meta, status, error, page, setPage, reload: load };
}

const Pager = ({ meta, page, setPage }: { meta: { total: number; totalPages: number } | null; page: number; setPage: (p: number) => void }) =>
  meta && meta.totalPages > 1 ? (
    <div className="flex items-center justify-between gap-2 border-t border-slate-800 px-4 py-3 text-xs text-slate-400">
      <span>صفحهٔ {fa(page)} از {fa(meta.totalPages)} · {fa(meta.total)} مورد</span>
      <div className="flex gap-2">
        <button onClick={() => setPage(Math.max(1, page - 1))} disabled={page <= 1} className="btn-ghost px-2 py-1 text-xs disabled:opacity-40">قبلی</button>
        <button onClick={() => setPage(Math.min(meta.totalPages, page + 1))} disabled={page >= meta.totalPages} className="btn-ghost px-2 py-1 text-xs disabled:opacity-40">بعدی</button>
      </div>
    </div>
  ) : null;

const State = ({ status, error, children }: { status: string; error: string; children?: ReactNode }) => {
  if (status === "loading") return <p className="p-6 text-sm text-slate-500">در حال بارگذاری…</p>;
  if (status === "forbidden") return <p className="m-4 rounded-xl border border-saff/30 bg-saff/10 p-4 text-sm text-saff">برای این بخش دسترسی نداری.</p>;
  if (status === "error") return <p className="m-4 rounded-xl border border-coral/30 bg-coral/10 p-4 text-sm text-coral">{error || "بارگذاری ممکن نشد."}</p>;
  return <>{children}</>;
};

const Filter = ({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: Array<[string, string]> }) => (
  <select value={value} onChange={(e) => onChange(e.target.value)} className="inp cursor-pointer" aria-label={label}>
    {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
  </select>
);

const Badge = ({ tone, children }: { tone: string; children: ReactNode }) => (
  <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-black ${tone}`}>{children}</span>
);

const th = "p-4 font-bold";
const Head = ({ cols }: { cols: string[] }) => (
  <tr className="border-b border-slate-800 text-right text-xs text-slate-500">
    {cols.map((c) => <th key={c} className={th}>{c}</th>)}
  </tr>
);

/* ───────────── overview ───────────── */

export function OverviewTab({ go, toast }: { go: (t: string) => void; toast: Toast }) {
  const [stats, setStats] = useState<AdminStatsDto | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error" | "forbidden">("loading");
  const [pendingReviews, setPendingReviews] = useState<Array<{ id: string; rating: number; comment: string; courseTitle?: string; userName?: string }>>([]);
  const [pendingPayments, setPendingPayments] = useState<Array<{ id: string; amountToman: number; gateway: string; userName: string; initiatedAt: string }>>([]);

  useEffect(() => {
    void (async () => {
      try {
        const [s, r, p] = await Promise.all([
          api<AdminStatsDto>("admin/stats"),
          apiPaged<{ id: string; rating: number; comment: string; courseTitle?: string; userName?: string }>("admin/reviews", { query: { status: "PENDING", pageSize: 5 } }),
          apiPaged<{ id: string; amountToman: number; gateway: string; userName: string; initiatedAt: string }>("admin/payments", { query: { status: "PENDING", pageSize: 5 } }),
        ]);
        setStats(s);
        setPendingReviews(r.items);
        setPendingPayments(p.items);
        setStatus("ready");
      } catch (e) {
        const err = e as ApiError;
        setStatus(err.code === "FORBIDDEN" ? "forbidden" : "error");
        if (err.code !== "FORBIDDEN") toast(err.message ?? "", "err");
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (status === "loading") return <p className="p-6 text-sm text-slate-500">در حال محاسبه…</p>;
  if (status === "forbidden") return <State status="forbidden" error="" />;
  if (status === "error" || !stats) return <State status="error" error="خواندن آمار ممکن نشد." />;

  const card = (label: string, value: string | number, tone: string, tab?: string) => {
    const body = (
      <>
        <p className={`font-display text-3xl ${tone}`}>{typeof value === "number" ? fa(value) : value}</p>
        <p className="mt-1 text-sm font-bold text-slate-400">{label}</p>
      </>
    );
    return (
      <div className="rounded-xl border border-slate-800 bg-ink p-5">
        {tab ? (
          <button onClick={() => go(tab!)} className="group w-full cursor-pointer text-right transition hover:border-turq/40 [&>p:first-child]:group-hover:text-turq">{body}</button>
        ) : body}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {card("کاربران", stats.users.total, "text-turq", "users")}
        {card("حساب‌های مسدود", stats.users.suspended, "text-coral", "users")}
        {card("ثبت‌نام‌های فعال", stats.enrolments.active, "text-saff", "enrolments")}
        {card("نظرات در انتظار تأیید", stats.reviews.pending, "text-saff", "reviews")}
        {card("دوره‌های منتشرشده", stats.courses.published, "text-turq", "courses")}
        {card("دوره‌های در انتظار انتشار", stats.courses.draft, "text-saff", "courses")}
        {card("فایل و مقاله", stats.content.files + stats.content.articlesPublished, "text-turq", "files")}
        {card("کارمندان", stats.users.staff, "text-slate-200")}
        {card("پیام‌های خوانده‌نشده", stats.messages.new, stats.messages.new ? "text-saff" : "text-slate-300", "messages")}
        {card("ایمیل‌های ناموفق", stats.mail.failed, stats.mail.failed ? "text-coral" : "text-slate-300", "notifications")}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-800 bg-ink2/70 p-6 lg:col-span-2">
          <h2 className="font-display text-xl text-slate-100">مالی (تومان)</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {card("فروش پرداخت‌شده", money(stats.finance.revenueToman), "text-turq", "finance")}
            {card("موجودی کیف پول کاربران", money(stats.finance.walletBalancesToman), "text-saff", "finance")}
            {card("پرداخت‌های در انتظار بررسی", stats.finance.pendingPayments, stats.finance.pendingPayments ? "text-coral" : "text-slate-300", "finance")}
          </div>
          <h3 className="mt-6 font-display text-lg text-slate-100">پرداخت‌های در انتظار</h3>
          <ul className="mt-3 space-y-2">
            {pendingPayments.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 rounded-lg bg-ink p-3.5 text-sm">
                <span className="font-bold text-slate-200">{p.userName}</span>
                <span className="hidden text-xs text-slate-500 sm:block">{gatewayLabel(p.gateway as "ZARINPAL")} · {jDate(Date.parse(p.initiatedAt))}</span>
                <span className="font-display text-saff">{money(p.amountToman)}</span>
              </li>
            ))}
            {pendingPayments.length === 0 && <li className="text-sm text-slate-500">پرداخت در انتظاری نیست.</li>}
          </ul>
        </div>
        <div className="rounded-xl border border-slate-800 bg-ink2/70 p-6">
          <h2 className="font-display text-xl text-slate-100">نظرات در انتظار</h2>
          <ul className="mt-4 space-y-3">
            {pendingReviews.map((r) => (
              <li key={r.id} className="rounded-lg bg-ink p-3">
                <Stars value={r.rating} size="w-3 h-3" />
                <p className="mt-1 truncate text-sm text-slate-200">{r.comment}</p>
                <p className="mt-1 text-[11px] text-slate-500">{r.userName ?? "دانش‌آموز"} · {r.courseTitle ?? ""}</p>
              </li>
            ))}
            {pendingReviews.length === 0 && <li className="text-sm text-slate-500">نظر در انتظاری نیست.</li>}
          </ul>
          <button onClick={() => go("reviews")} className="btn-ghost mt-4">صفحهٔ نظرات</button>
        </div>
      </div>
    </div>
  );
}

/* ───────────── enrolments ───────────── */

type EnrolmentRow = { id: string; user: { id: string; fullName: string }; courseId: string; courseTitle: string; status: string; source: string; progressPct: number; enrolledAt: string; completedAt: string | null };
const ENROL_SOURCE: Record<string, string> = { MANUAL: "دستی", ROOMIT: "رومیت", PAYMENT: "خرید" };

export function EnrolmentsTab({ courses, toast }: { courses: Array<{ id: string; title: string }>; toast: Toast }) {
  const [statusF, setStatusF] = useState("");
  const [q, setQ] = useState("");
  const list = usePaged<EnrolmentRow>("admin/enrollments", { status: statusF || undefined, q: q || undefined });
  const [manual, setManual] = useState<{ userId: string; courseId: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const setStatus = async (row: EnrolmentRow, status: string) => {
    setBusy(true);
    try {
      await api(`admin/enrollments/${row.id}`, { method: "PATCH", body: { status } });
      toast("وضعیت ثبت‌نام ذخیره شد.");
      void list.reload();
    } catch (e) {
      toast((e as ApiError).message || "ذخیره ممکن نشد.", "err");
    } finally {
      setBusy(false);
    }
  };

  const enrol = async () => {
    if (!manual || manual.userId.trim().length < 10 || !manual.courseId) { toast("شناسهٔ کاربر و دوره را کامل بنویس.", "err"); return; }
    setBusy(true);
    try {
      await api("admin/enrollments", { method: "POST", body: manual });
      toast("ثبت‌نام دستی انجام شد.");
      setManual(null);
      void list.reload();
    } catch (e) {
      toast((e as ApiError).message || "ثبت‌نام ممکن نشد.", "err");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-2xl text-slate-100">ثبت‌نام‌ها</h2>
        <div className="flex flex-wrap gap-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="جست‌وجوی نام دانش‌آموز…" className="inp w-56" />
          <Filter label="وضعیت ثبت‌نام" value={statusF} onChange={setStatusF} options={[["", "همهٔ وضعیت‌ها"], ["ACTIVE", "فعال"], ["COMPLETED", "کامل‌شده"], ["CANCELLED", "لغوشده"]]} />
          <button onClick={() => setManual({ userId: "", courseId: courses[0]?.id ?? "" })} className="btn-saff">ثبت‌نام دستی</button>
        </div>
      </div>
      <p className="rounded-xl border border-slate-800 bg-ink2/50 p-4 text-xs leading-6 text-slate-500">ثبت‌نام‌های خریداری‌شده (منبع: خرید) با استرداد سفارش لغو می‌شوند؛ این‌جا فقط وضعیت را تغییر بده. لغو و دوباره‌فعال‌سازی، مجوز پخش ویدئو را هم مسدود/برمی‌گرداند.</p>
      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-ink2/70">
        <table className="w-full min-w-[760px] text-sm">
          <thead><Head cols={["دانش‌آموز", "دوره", "منبع", "پیشرفت", "وضعیت", "تاریخ", ""]} /></thead>
          <State status={list.status} error={list.error}>
            <tbody>
              {list.items.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-slate-500">ثبت‌نامی با این فیلتر نیست.</td></tr>}
              {list.items.map((e) => (
                <tr key={e.id} className="border-b border-slate-800/60">
                  <td className={th}>
                    <p className="font-bold text-slate-200">{e.user.fullName}</p>
                    <p className="text-[11px] text-slate-500" dir="ltr">{e.user.id}</p>
                  </td>
                  <td className={th}>{e.courseTitle}</td>
                  <td className={th}>{ENROL_SOURCE[e.source] ?? e.source}</td>
                  <td className={th}>{fa(e.progressPct)}٪</td>
                  <td className={th}><Badge tone={e.status === "ACTIVE" ? "bg-turq/12 text-turq" : e.status === "COMPLETED" ? "bg-saff/12 text-saff" : "bg-coral/12 text-coral"}>{e.status === "ACTIVE" ? "فعال" : e.status === "COMPLETED" ? "کامل‌شده" : "لغوشده"}</Badge></td>
                  <td className={th}>{jDate(Date.parse(e.enrolledAt))}</td>
                  <td className={th}>
                    <div className="flex gap-1">
                      {e.status !== "ACTIVE" && <button disabled={busy} onClick={() => void setStatus(e, "ACTIVE")} className="btn-ghost px-2 py-1 text-xs disabled:opacity-50">فعال</button>}
                      {e.status !== "CANCELLED" && <button disabled={busy} onClick={() => void setStatus(e, "CANCELLED")} className="btn-ghost px-2 py-1 text-xs text-coral disabled:opacity-50">لغو</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </State>
        </table>
        <Pager meta={list.meta} page={list.page} setPage={list.setPage} />
      </div>

      <Modal open={!!manual} onClose={() => setManual(null)} title="ثبت‌نام دستی">
        {manual && (
          <div className="space-y-4">
            <label className="block"><span className="mb-1.5 block text-xs font-bold text-slate-400">شناسهٔ کاربر (از فهرست کاربران)</span>
              <input value={manual.userId} onChange={(e) => setManual({ ...manual, userId: e.target.value.trim() })} className="inp" dir="ltr" /></label>
            <label className="block"><span className="mb-1.5 block text-xs font-bold text-slate-400">دوره</span>
              <select value={manual.courseId} onChange={(e) => setManual({ ...manual, courseId: e.target.value })} className="inp cursor-pointer">
                {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
              </select></label>
            <p className="text-xs leading-6 text-slate-500">ثبت‌نام دستی برای دوره‌های بدون خرید است. برای دوره‌های خریدنی، دانش‌آموز باید سفارش بدهد یا کارمند از بخش «مالی» موجودی کیف پول را تنظیم کند.</p>
            <button onClick={() => void enrol()} disabled={busy} className="btn-saff w-full justify-center py-3">ثبت‌نام</button>
          </div>
        )}
      </Modal>
    </div>
  );
}

/* ───────────── SpotPlayer licences ───────────── */

const LICENCE_TONE: Record<string, string> = { ACTIVE: "bg-turq/12 text-turq", REVOKED: "bg-coral/12 text-coral", FAILED: "bg-saff/12 text-saff", PENDING: "bg-slate-700 text-slate-300" };

export function LicencesTab({ courses, toast }: { courses: Array<{ id: string; title: string }>; toast: Toast }) {
  const [statusF, setStatusF] = useState("");
  const [courseF, setCourseF] = useState("");
  const list = usePaged<SpotLicenceDto>("admin/spot-licences", { status: statusF || undefined, courseId: courseF || undefined });
  const [busy, setBusy] = useState<string | null>(null);

  const act = async (row: SpotLicenceDto, op: "revoke" | "restore" | "retry") => {
    setBusy(row.id);
    try {
      const res = await api<{ status: string; lastError: string | null }>(`admin/spot-licences/${row.id}/${op}`, { method: "POST", body: {} });
      if (res.lastError && res.status === "ACTIVE") toast(`اسپات‌پلیر این تغییر را نپذیرفت: ${res.lastError}`, "err");
      else toast(op === "revoke" ? "مجوز مسدود شد." : op === "restore" ? "مجوز برگردانده شد." : "صدور مجوز دوباره انجام شد.");
      void list.reload();
    } catch (e) {
      toast((e as ApiError).message || "انجام نشد.", "err");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-2xl text-slate-100">مجوزهای پخش ویدئو (اسپات‌پلیر)</h2>
        <div className="flex flex-wrap gap-2">
          <Filter label="دوره" value={courseF} onChange={setCourseF} options={[["", "همهٔ دوره‌ها"], ...courses.map((c): [string, string] => [c.id, c.title])]} />
          <Filter label="وضعیت مجوز" value={statusF} onChange={setStatusF} options={[["", "همهٔ وضعیت‌ها"], ["ACTIVE", "فعال"], ["REVOKED", "مسدود"], ["FAILED", "ناموفق"], ["PENDING", "در انتظار"]]} />
        </div>
      </div>
      <p className="rounded-xl border border-slate-800 bg-ink2/50 p-4 text-xs leading-6 text-slate-500">مجوز برای هر ثبت‌نام در دوره‌های دارای ویدئوی میزبان‌شده صادر می‌شود. مسدودسازی فقط وقتی ثبت می‌شود که اسپات‌پلیر آن را پذیرفته باشد؛ در غیر این صورت همان مجوز فعال می‌ماند و دلیل خطا نمایش داده می‌شود. کلید مجوز هرگز این‌جا نمایش داده نمی‌شود.</p>
      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-ink2/70">
        <table className="w-full min-w-[820px] text-sm">
          <thead><Head cols={["دانش‌آموز", "دوره", "وضعیت", "تلاش‌ها", "آخرین خطا", "صدور", ""]} /></thead>
          <State status={list.status} error={list.error}>
            <tbody>
              {list.items.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-slate-500">مجوزی با این فیلتر نیست.</td></tr>}
              {list.items.map((l) => (
                <tr key={l.id} className="border-b border-slate-800/60">
                  <td className={th}><p className="font-bold text-slate-200">{l.userName}</p><p className="text-[11px] text-slate-500" dir="ltr">{l.userId}</p></td>
                  <td className={th}>{l.courseTitle}</td>
                  <td className={th}><Badge tone={LICENCE_TONE[l.status] ?? "bg-slate-700 text-slate-300"}>{l.status === "ACTIVE" ? "فعال" : l.status === "REVOKED" ? "مسدود" : l.status === "FAILED" ? "ناموفق" : "در انتظار"}</Badge></td>
                  <td className={th}>{fa(l.attempts)}</td>
                  <td className={`${th} max-w-[220px] truncate text-xs text-coral`} title={l.lastError ?? ""}>{l.lastError ?? "—"}</td>
                  <td className={th}>{l.issuedAt ? jDate(Date.parse(l.issuedAt)) : "—"}</td>
                  <td className={th}>
                    <div className="flex gap-1">
                      {l.status === "ACTIVE" && <button disabled={busy === l.id} onClick={() => void act(l, "revoke")} className="btn-ghost px-2 py-1 text-xs text-coral disabled:opacity-50">مسدود</button>}
                      {l.status === "REVOKED" && <button disabled={busy === l.id} onClick={() => void act(l, "restore")} className="btn-ghost px-2 py-1 text-xs disabled:opacity-50">برگردان</button>}
                      {(l.status === "FAILED" || l.status === "PENDING") && <button disabled={busy === l.id} onClick={() => void act(l, "retry")} className="btn-ghost px-2 py-1 text-xs disabled:opacity-50">صدور دوباره</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </State>
        </table>
        <Pager meta={list.meta} page={list.page} setPage={list.setPage} />
      </div>
    </div>
  );
}

/* ───────────── finance ───────────── */

type OrderRow = { id: string; userId: string; userName: string; status: string; totalToman: number; items: Array<{ courseId: string; title: string; priceToman: number }>; paidWith: string | null; paidAt: string | null; createdAt: string };
type PaymentRow = { id: string; userId: string; userName: string; purpose: string; description: string; orderId: string | null; amountToman: number; gateway: string; status: string; reference: string | null; failureReason: string | null; initiatedAt: string };

export function FinanceTab({ toast }: { toast: Toast }) {
  const [orderF, setOrderF] = useState("");
  const [payF, setPayF] = useState("");
  const orders = usePaged<OrderRow>("admin/orders", { status: orderF || undefined });
  const payments = usePaged<PaymentRow>("admin/payments", { status: payF || undefined });
  const [refund, setRefund] = useState<OrderRow | null>(null);
  const [refundForm, setRefundForm] = useState<{ method: "WALLET" | "MANUAL"; note: string }>({ method: "WALLET", note: "" });
  const [adjust, setAdjust] = useState<{ userId: string; delta: string; reason: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const doRefund = async () => {
    if (!refund) return;
    if (refundForm.note.trim().length < 3) { toast("دلیل استرداد را بنویس.", "err"); return; }
    setBusy(true);
    try {
      await api(`admin/orders/${refund.id}/refund`, { method: "POST", body: refundForm });
      toast(refundForm.method === "WALLET" ? "مبلغ به کیف پول دانش‌آموز برگشت و دسترسی دوره بسته شد." : "استرداد دستی ثبت شد و دسترسی دوره بسته شد.");
      setRefund(null);
      void orders.reload();
    } catch (e) {
      toast((e as ApiError).message || "استرداد ممکن نشد.", "err");
    } finally {
      setBusy(false);
    }
  };

  const doAdjust = async () => {
    if (!adjust) return;
    const delta = Number(adjust.delta.replace(/[^\d-]/g, ""));
    if (!delta || !adjust.reason.trim()) { toast("مبلغ (مثبت یا منفی) و دلیل را بنویس.", "err"); return; }
    setBusy(true);
    try {
      const res = await api<{ balanceToman: number }>(`admin/users/${adjust.userId}/wallet/adjust`, { method: "POST", body: { deltaToman: delta, reason: adjust.reason } });
      toast(`موجودی جدید: ${money(res.balanceToman)}`);
      setAdjust(null);
    } catch (e) {
      toast((e as ApiError).message || "تنظیم ممکن نشد.", "err");
    } finally {
      setBusy(false);
    }
  };

  const checkPayment = async (p: PaymentRow) => {
    setBusy(true);
    try {
      const res = await api<{ status: string }>(`admin/payments/${p.id}/check`, { method: "POST", body: {} });
      toast(`درگاه پاسخ داد: ${PAYMENT_LABEL[res.status as keyof typeof PAYMENT_LABEL] ?? res.status}`);
      void payments.reload();
      void orders.reload();
    } catch (e) {
      toast((e as ApiError).message || "بررسی ممکن نشد.", "err");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-2xl text-slate-100">مالی</h2>
        <button onClick={() => setAdjust({ userId: "", delta: "", reason: "" })} className="btn-saff">تنظیم موجودی کیف پول</button>
      </div>
      <p className="rounded-xl border border-slate-800 bg-ink2/50 p-4 text-xs leading-6 text-slate-500">پرداخت‌ها را فقط درگاه تأیید می‌کند؛ دکمهٔ «بررسی با درگاه» همان استعلام را دوباره انجام می‌دهد. استرداد به کیف پول، مبلغ را به حساب دانش‌آموز برمی‌گرداند؛ استرداد دستی فقط ثبت می‌شود و هیچ پولی از طرف سیستم جابه‌جا نمی‌شود. هر تغییر با شناسهٔ کارمند در گزارش‌ها ثبت است.</p>

      <section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-display text-lg text-slate-100">سفارش‌ها</h3>
          <Filter label="وضعیت سفارش" value={orderF} onChange={setOrderF} options={[["", "همهٔ سفارش‌ها"], ["PENDING", "در انتظار پرداخت"], ["PAID", "پرداخت‌شده"], ["REFUNDED", "مستردشده"], ["CANCELLED", "لغوشده"]]} />
        </div>
        <div className="mt-3 overflow-x-auto rounded-xl border border-slate-800 bg-ink2/70">
          <table className="w-full min-w-[760px] text-sm">
            <thead><Head cols={["دانش‌آموز", "اقلام", "مبلغ", "پرداخت با", "وضعیت", "تاریخ", ""]} /></thead>
            <State status={orders.status} error={orders.error}>
              <tbody>
                {orders.items.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-slate-500">سفارشی نیست.</td></tr>}
                {orders.items.map((o) => (
                  <tr key={o.id} className="border-b border-slate-800/60">
                    <td className={th}><p className="font-bold text-slate-200">{o.userName}</p><p className="text-[11px] text-slate-500" dir="ltr">{o.id}</p></td>
                    <td className={`${th} max-w-[260px]`}><p className="truncate text-xs text-slate-300">{o.items.map((i) => i.title).join("، ")}</p></td>
                    <td className={`${th} font-display text-saff`}>{money(o.totalToman)}</td>
                    <td className={th}>{o.paidWith === "WALLET" ? "کیف پول" : o.paidWith ? gatewayLabel(o.paidWith as "ZARINPAL") : "—"}</td>
                    <td className={th}><Badge tone={o.status === "PAID" ? "bg-turq/12 text-turq" : o.status === "PENDING" ? "bg-saff/12 text-saff" : "bg-coral/12 text-coral"}>{ORDER_LABEL[o.status as keyof typeof ORDER_LABEL] ?? o.status}</Badge></td>
                    <td className={th}>{jDate(Date.parse(o.createdAt))}</td>
                    <td className={th}>{o.status === "PAID" && <button onClick={() => { setRefund(o); setRefundForm({ method: "WALLET", note: "" }); }} className="btn-ghost px-2 py-1 text-xs text-coral">استرداد</button>}</td>
                  </tr>
                ))}
              </tbody>
            </State>
          </table>
          <Pager meta={orders.meta} page={orders.page} setPage={orders.setPage} />
        </div>
      </section>

      <section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-display text-lg text-slate-100">پرداخت‌های درگاه</h3>
          <Filter label="وضعیت پرداخت" value={payF} onChange={setPayF} options={[["", "همهٔ پرداخت‌ها"], ["PENDING", "در انتظار تأیید"], ["PAID", "پرداخت‌شده"], ["FAILED", "ناموفق"]]} />
        </div>
        <div className="mt-3 overflow-x-auto rounded-xl border border-slate-800 bg-ink2/70">
          <table className="w-full min-w-[780px] text-sm">
            <thead><Head cols={["دانش‌آموز", "شرح", "مبلغ", "درگاه", "وضعیت", "مرجع درگاه", ""]} /></thead>
            <State status={payments.status} error={payments.error}>
              <tbody>
                {payments.items.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-slate-500">پرداختی نیست.</td></tr>}
                {payments.items.map((p) => (
                  <tr key={p.id} className="border-b border-slate-800/60">
                    <td className={th}><p className="font-bold text-slate-200">{p.userName}</p></td>
                    <td className={`${th} max-w-[220px]`}><p className="truncate text-xs text-slate-300">{paymentTitle({ purpose: p.purpose as "WALLET_TOPUP" | "ORDER", description: p.description })}</p>{p.failureReason && <p className="truncate text-[11px] text-coral">{p.failureReason}</p>}</td>
                    <td className={`${th} font-display text-saff`}>{money(p.amountToman)}</td>
                    <td className={th}>{gatewayLabel(p.gateway as "ZARINPAL")}</td>
                    <td className={th}><Badge tone={p.status === "PAID" ? "bg-turq/12 text-turq" : p.status === "PENDING" ? "bg-saff/12 text-saff" : "bg-coral/12 text-coral"}>{PAYMENT_LABEL[p.status as keyof typeof PAYMENT_LABEL] ?? p.status}</Badge></td>
                    <td className={`${th} text-xs text-slate-400`} dir="ltr">{p.reference ?? "—"}</td>
                    <td className={th}>{p.status === "PENDING" && <button disabled={busy} onClick={() => void checkPayment(p)} className="btn-ghost px-2 py-1 text-xs disabled:opacity-50">بررسی با درگاه</button>}</td>
                  </tr>
                ))}
              </tbody>
            </State>
          </table>
          <Pager meta={payments.meta} page={payments.page} setPage={payments.setPage} />
        </div>
      </section>

      <Modal open={!!refund} onClose={() => setRefund(null)} title="استرداد سفارش">
        {refund && (
          <div className="space-y-4">
            <p className="text-sm leading-7 text-slate-400">{refund.items.map((i) => i.title).join("، ")} — {money(refund.totalToman)} برای {refund.userName}.</p>
            <label className="flex items-center gap-2 text-sm"><input type="radio" checked={refundForm.method === "WALLET"} onChange={() => setRefundForm({ ...refundForm, method: "WALLET" })} /> بازگشت مبلغ به کیف پول دانش‌آموز</label>
            <label className="flex items-center gap-2 text-sm"><input type="radio" checked={refundForm.method === "MANUAL"} onChange={() => setRefundForm({ ...refundForm, method: "MANUAL" })} /> استرداد دستی (بیرون از سیستم — فقط ثبت می‌شود)</label>
            <label className="block"><span className="mb-1.5 block text-xs font-bold text-slate-400">دلیل / توضیح</span>
              <textarea value={refundForm.note} onChange={(e) => setRefundForm({ ...refundForm, note: e.target.value })} rows={2} className="inp resize-none" /></label>
            <p className="text-xs leading-6 text-slate-500">دسترسی دوره‌هایی که با این خرید به دانش‌آموز رسیده بسته می‌شود؛ صورتحساب این خرید نگه داشته می‌شود</p>
            <button onClick={() => void doRefund()} disabled={busy} className="btn-saff w-full justify-center py-3">ثبت استرداد</button>
          </div>
        )}
      </Modal>

      <Modal open={!!adjust} onClose={() => setAdjust(null)} title="تنظیم موجودی کیف پول">
        {adjust && (
          <div className="space-y-4">
            <p className="text-xs leading-6 text-slate-500">شناسهٔ کاربر را از فهرست کاربران بردار. مبلغ مثبت = افزایش، منفی = کاهش. این تغییر در گزارش‌ها با نام کارمند ثبت می‌شود.</p>
            <label className="block"><span className="mb-1.5 block text-xs font-bold text-slate-400">شناسهٔ کاربر</span>
              <input value={adjust.userId} onChange={(e) => setAdjust({ ...adjust, userId: e.target.value.trim() })} className="inp" dir="ltr" /></label>
            <label className="block"><span className="mb-1.5 block text-xs font-bold text-slate-400">مبلغ (تومان — منفی برای کاهش)</span>
              <input value={adjust.delta} onChange={(e) => setAdjust({ ...adjust, delta: e.target.value })} className="inp" dir="ltr" inputMode="numeric" placeholder="مثلاً 100000 یا -50000" /></label>
            <label className="block"><span className="mb-1.5 block text-xs font-bold text-slate-400">دلیل</span>
              <input value={adjust.reason} onChange={(e) => setAdjust({ ...adjust, reason: e.target.value })} className="inp" /></label>
            <button onClick={() => void doAdjust()} disabled={busy} className="btn-saff w-full justify-center py-3">ثبت</button>
          </div>
        )}
      </Modal>
    </div>
  );
}

/* ───────────── settings ───────────── */

const GROUP_LABEL: Record<string, string> = { site: "سایت", billing: "پرداخت و کیف پول" };

export function SettingsTab({ toast }: { toast: Toast }) {
  const [rows, setRows] = useState<SettingItemDto[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error" | "forbidden">("loading");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const r = await api<SettingItemDto[]>("admin/settings");
        setRows(r);
        setStatus("ready");
      } catch (e) {
        const err = e as ApiError;
        setStatus(err.code === "FORBIDDEN" ? "forbidden" : "error");
      }
    })();
  }, []);

  const save = async (row: SettingItemDto) => {
    const raw = draft[row.key];
    let value: unknown = raw;
    if (row.kind === "number") {
      value = Number(raw);
      if (!Number.isFinite(value)) { toast("عدد معتبر وارد کن.", "err"); return; }
    }
    setBusy(row.key);
    try {
      await api("admin/settings", { method: "PATCH", body: { key: row.key, value } });
      setRows((rs) => rs.map((x) => (x.key === row.key ? { ...x, value } : x)));
      setDraft((d) => { const n = { ...d }; delete n[row.key]; return n; });
      toast("تنظیم ذخیره شد.");
    } catch (e) {
      toast((e as ApiError).message || "ذخیره ممکن نشد.", "err");
    } finally {
      setBusy(null);
    }
  };

  if (status === "loading") return <p className="p-6 text-sm text-slate-500">در حال بارگذاری…</p>;
  if (status !== "ready") return <State status={status} error="خواندن تنظیمات ممکن نشد." />;
  const groups = [...new Set(rows.map((r) => r.group))];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between"><h2 className="font-display text-2xl text-slate-100">تنظیمات سامانه</h2></div>
      <p className="rounded-xl border border-slate-800 bg-ink2/50 p-4 text-xs leading-6 text-slate-500">فقط کلیدهای ثبت‌شده قابل تغییرند و اعتبارسنجی روی سرور انجام می‌شود. تنظیم‌های درگاه و کلیدهای محرمانه در فایل محیط سرور هستند و از این‌جا تغییر نمی‌کنند.</p>
      {groups.map((g) => (
        <div key={g} className="rounded-xl border border-slate-800 bg-ink2/70 p-5">
          <h3 className="font-display text-lg text-slate-100">{GROUP_LABEL[g] ?? g}</h3>
          <div className="mt-4 divide-y divide-slate-800 overflow-x-auto">
            {rows.filter((r) => r.group === g).map((r) => {
              const current = draft[r.key] ?? String(r.value ?? "");
              const dirty = draft[r.key] !== undefined && draft[r.key] !== String(r.value ?? "");
              return (
                <div key={r.key} className="flex min-w-[500px] items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-slate-200">{r.label}</p>
                    <p className="text-[11px] text-slate-500" dir="ltr">{r.key}{r.isPublic ? " · عمومی" : ""}</p>
                  </div>
                  {r.kind === "boolean" ? (
                    <select value={current} onChange={(e) => setDraft({ ...draft, [r.key]: e.target.value })} className="inp w-56 shrink-0"><option value="true">روشن</option><option value="false">خاموش</option></select>
                  ) : (
                    <input value={current} onChange={(e) => setDraft({ ...draft, [r.key]: e.target.value })} className="inp w-56 shrink-0" dir={r.kind === "number" ? "ltr" : "rtl"} inputMode={r.kind === "number" ? "numeric" : undefined} />
                  )}
                  <button onClick={() => void save(r)} disabled={!dirty || busy === r.key} className="btn-saff px-3 py-1.5 text-xs disabled:opacity-40">{busy === r.key ? "…" : "ذخیره"}</button>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/* ───────────── audit log ───────────── */

type AuditRow = { id: string; actorId: string | null; actorName: string | null; action: string; entityType: string | null; entityId: string | null; metadata: Record<string, unknown> | null; ip: string | null; createdAt: string };

export function AuditTab() {
  const [q, setQ] = useState("");
  const [action, setAction] = useState("");
  const list = usePaged<AuditRow>("audit-logs", { q: q || undefined, action: action || undefined });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-2xl text-slate-100">گزارش‌ها (گزارش تغییرات)</h2>
        <div className="flex flex-wrap gap-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="نام کارمند…" className="inp w-56" />
          <input value={action} onChange={(e) => setAction(e.target.value)} placeholder="نام عملیات، مثل billing.payment_paid" className="inp w-72" dir="ltr" />
        </div>
      </div>
      <p className="rounded-xl border border-slate-800 bg-ink2/50 p-4 text-xs leading-6 text-slate-500">این گزارش فقط افزوده می‌شود و تغییر یا حذف آن از این‌جا ممکن نیست. داده‌های حساس (گذرواژه، کد تأیید، کلید) هرگز در آن نوشته نمی‌شوند.</p>
      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-ink2/70">
        <table className="w-full min-w-[820px] text-sm">
          <thead><Head cols={["زمان", "کارمند", "عملیات", "موضوع", "جزئیات", "IP"]} /></thead>
          <State status={list.status} error={list.error}>
            <tbody>
              {list.items.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-slate-500">گزارشی نیست.</td></tr>}
              {list.items.map((r) => (
                <tr key={r.id} className="border-b border-slate-800/60">
                  <td className={`${th} whitespace-nowrap text-xs`}>{jDate(Date.parse(r.createdAt))}</td>
                  <td className={th}><p className="font-bold text-slate-200">{r.actorName ?? "سیستم"}</p><p className="text-[11px] text-slate-500" dir="ltr">{r.actorId ?? ""}</p></td>
                  <td className={`${th} text-xs`} dir="ltr">{r.action}</td>
                  <td className={`${th} text-xs text-slate-400`}>{r.entityType ?? "—"}{r.entityId ? ` · ${r.entityId}` : ""}</td>
                  <td className={`${th} max-w-[320px] truncate font-mono text-[11px] text-slate-400`} dir="ltr" title={JSON.stringify(r.metadata ?? {})}>{JSON.stringify(r.metadata ?? {})}</td>
                  <td className={`${th} text-xs text-slate-500`} dir="ltr">{r.ip ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </State>
        </table>
        <Pager meta={list.meta} page={list.page} setPage={list.setPage} />
      </div>
    </div>
  );
}


/* ───────────── contact inbox (پیام‌ها) ───────────── */

const CONTACT_TONE: Record<ContactStatus, string> = {
  NEW: "bg-saff/12 text-saff",
  READ: "bg-turq/12 text-turq",
  ARCHIVED: "bg-slate-700 text-slate-300",
};

/** the public "ارتباط با ما" form lands here; staff read and triage the messages */
export function MessagesTab({ toast }: { toast: Toast }) {
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const list = usePaged<ContactMessageDto>("admin/messages", { q: q || undefined, status: status || undefined });

  const change = async (m: ContactMessageDto, next: ContactStatus) => {
    try {
      await setContactStatus(m.id, next);
      list.reload();
      toast(`وضعیت پیام به «${CONTACT_STATUS_LABEL[next]}» تغییر کرد.`, "ok");
    } catch (e) {
      toast((e as ApiError).message || "تغییر وضعیت ممکن نشد.", "err");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-2xl text-slate-100">صندوق پیام‌ها {list.meta ? `(${fa(list.meta.total)})` : ""}</h2>
        <div className="flex flex-wrap gap-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="جست‌وجو در موضوع…" className="inp w-56" />
          <Filter label="وضعیت" value={status} onChange={setStatus} options={[["", "همه"], ["NEW", "جدید"], ["READ", "خوانده‌شده"], ["ARCHIVED", "بایگانی"]]} />
        </div>
      </div>
      <p className="rounded-xl border border-slate-800 bg-ink2/50 p-4 text-xs leading-6 text-slate-500">
        پیام‌های فرم «ارتباط با ما» این‌جا می‌آیند. نشانی و شمارهٔ تماس رمزگذاری‌شده نگه داشته می‌شوند و فقط از همین صفحه خوانده می‌شوند؛ تغییر وضعیت در گزارش‌ها ثبت می‌شود.
      </p>
      <div className="space-y-3">
        <State status={list.status} error={list.error}>
          {list.items.length === 0 && <p className="rounded-xl border border-dashed border-slate-700 p-10 text-center text-sm text-slate-500">پیامی با این وضعیت نیست.</p>}
          {list.items.map((m) => {
            const open = openId === m.id;
            return (
              <article key={m.id} className={`rounded-xl border bg-ink2/70 p-5 ${m.status === "NEW" ? "border-saff/40" : "border-slate-800"}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button onClick={() => setOpenId(open ? null : m.id)} className="cursor-pointer text-right">
                    <p className="text-sm font-black text-slate-100">{m.subject}</p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      {m.name} · {jDate(Date.parse(m.createdAt))} · {relTime(m.createdAt)}
                    </p>
                  </button>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={CONTACT_TONE[m.status]}>{CONTACT_STATUS_LABEL[m.status]}</Badge>
                    {m.status !== "READ" && <button onClick={() => change(m, "READ")} className="btn-ghost px-3 py-1 text-xs">خواندم</button>}
                    {m.status !== "ARCHIVED" && <button onClick={() => change(m, "ARCHIVED")} className="btn-ghost px-3 py-1 text-xs">بایگانی</button>}
                    {m.status === "ARCHIVED" && <button onClick={() => change(m, "NEW")} className="btn-ghost px-3 py-1 text-xs">بازگردانی به جدید</button>}
                  </div>
                </div>
                {open && (
                  <div className="mt-4 border-t border-slate-800 pt-4">
                    <p className="text-xs text-slate-500">
                      راه تماس: {m.email && <span dir="ltr">{m.email}</span>}
                      {m.email && m.phone && " · "}
                      {m.phone && <span dir="ltr">{m.phone}</span>}
                      {!m.email && !m.phone && "—"}
                    </p>
                    <p className="mt-3 whitespace-pre-wrap text-sm leading-8 text-slate-300">{m.body}</p>
                    {m.readAt && <p className="mt-3 text-[11px] text-slate-600">خوانده‌شده در {jDate(Date.parse(m.readAt))}</p>}
                  </div>
                )}
              </article>
            );
          })}
        </State>
        <Pager meta={list.meta} page={list.page} setPage={list.setPage} />
      </div>
    </div>
  );
}

/* ───────────── notifications & mail log (اطلاعیه‌ها) ───────────── */

export function NotificationsTab({ courses, toast }: { courses: Array<{ id: string; title: string }>; toast: Toast }) {
  const [audience, setAudience] = useState<BroadcastInput["audience"]>("ALL_STUDENTS");
  const [courseId, setCourseId] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [link, setLink] = useState("");
  const [email, setEmail] = useState(false);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ recipients: number; emailed: boolean } | null>(null);
  const [kind, setKind] = useState("");
  const list = usePaged<AdminNotificationDto>("admin/notifications", { kind: kind || undefined });
  const [mailStatus, setMailStatus] = useState("");
  const mail = usePaged<MailLogDto>("admin/mail", { status: mailStatus || undefined });

  const send = async () => {
    if (sending) return;
    setSending(true);
    setResult(null);
    try {
      const res = await broadcast({
        audience,
        ...(audience === "ENROLLED" ? { courseId } : {}),
        title: title.trim(),
        body: body.trim(),
        ...(link.trim() ? { link: link.trim() } : {}),
        email,
      });
      setResult(res);
      setTitle(""); setBody(""); setLink("");
      list.reload();
      mail.reload();
      toast(`اطلاعیه برای ${fa(res.recipients)} دانش‌آموز ثبت شد${res.emailed ? "؛ ایمیل‌ها در پس‌زمینه ارسال می‌شوند" : ""}.`, "ok");
    } catch (e) {
      toast((e as ApiError).message || "ارسال اطلاعیه ممکن نشد.", "err");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        <div className="rounded-xl border border-slate-800 bg-ink2/70 p-6">
          <h2 className="font-display text-xl text-slate-100">اطلاعیهٔ جدید</h2>
          <p className="mt-2 text-xs leading-6 text-slate-500">برای همهٔ دانش‌آموزهای فعال، یا فقط دانش‌آموزهای یک دوره. اطلاعیه در «اعلان‌ها»ی هر دانش‌آموز می‌نشیند؛ ایمیل فقط برای کسانی که نشانی دارند و در صورت انتخاب شما ارسال می‌شود.</p>
          <div className="mt-4 space-y-3">
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">گیرندگان</span>
              <select value={audience} onChange={(e) => setAudience(e.target.value as BroadcastInput["audience"])} className="inp cursor-pointer">
                <option value="ALL_STUDENTS">همهٔ دانش‌آموزان فعال</option>
                <option value="ENROLLED">دانش‌آموزان یک دوره</option>
              </select>
            </label>
            {audience === "ENROLLED" && (
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-400">دوره</span>
                <select value={courseId} onChange={(e) => setCourseId(e.target.value)} className="inp cursor-pointer">
                  <option value="">— انتخاب کن —</option>
                  {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                </select>
              </label>
            )}
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">عنوان</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} className="inp" maxLength={160} />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">متن</span>
              <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={5} className="inp resize-none" maxLength={1000} />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">پیوند داخل سایت (اختیاری، مثل /courses)</span>
              <input value={link} onChange={(e) => setLink(e.target.value)} className="inp" dir="ltr" placeholder="/learn" maxLength={300} />
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-300">
              <input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} className="h-4 w-4 accent-turq" />
              ایمیل هم ارسال شود (در پس‌زمینه؛ وضعیت هر ارسال در جدول پایین)
            </label>
            <button onClick={send} disabled={sending || title.trim().length < 3 || body.trim().length < 10 || (audience === "ENROLLED" && !courseId)} className="btn-saff disabled:opacity-40">
              {sending ? "در حال ارسال…" : "ثبت اطلاعیه"}
            </button>
            {result && (
              <p className="rounded-lg border border-turq/30 bg-turq/10 p-3 text-xs leading-6 text-turq">
                ثبت شد برای {fa(result.recipients)} نفر{result.emailed ? " — ایمیل‌ها در حال ارسال‌اند" : ""}.
              </p>
            )}
          </div>
        </div>

        <div className="space-y-4">
          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-ink2/70">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3">
              <h3 className="font-bold text-slate-100">آخرین اعلان‌ها</h3>
              <Filter label="نوع" value={kind} onChange={setKind} options={[["", "همه"], ...(["PAYMENT_PAID", "ORDER_DELIVERED", "REVIEW_DECIDED", "REFUND", "WELCOME_BONUS", "ADMIN"] as NotificationKind[]).map((k): [string, string] => [k, NOTIFICATION_LABEL[k]])]} />
            </div>
            <State status={list.status} error={list.error}>
              <ul className="divide-y divide-slate-800/60">
                {list.items.length === 0 && <li className="p-6 text-center text-sm text-slate-500">اعلانی نیست.</li>}
                {list.items.map((n) => (
                  <li key={n.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                    <span className="flex min-w-0 items-start gap-3">
                      <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[9px] font-black ${NOTIFICATION_TONE[n.kind]}`}>{NOTIFICATION_LABEL[n.kind]}</span>
                      <span className="min-w-0">
                        <span className="block text-sm font-bold text-slate-200">{n.title}</span>
                        <span className="block text-xs text-slate-500">{n.userName} · {relTime(n.createdAt)} {n.readAt ? "" : "· خوانده‌نشده"}{n.link ? ` · ${n.link}` : ""}</span>
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </State>
            <Pager meta={list.meta} page={list.page} setPage={list.setPage} />
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-ink2/70">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3">
              <h3 className="font-bold text-slate-100">گزارش ایمیل‌ها</h3>
              <Filter label="وضعیت ایمیل" value={mailStatus} onChange={setMailStatus} options={[["", "همه"], ...(["PENDING", "SENT", "FAILED"] as MailStatus[]).map((s): [string, string] => [s, MAIL_STATUS_LABEL[s]])]} />
            </div>
            <p className="border-b border-slate-800 px-4 py-2 text-[11px] leading-5 text-slate-500">«ارسال شد» فقط وقتی ثبت می‌شود که سرویس ایمیل تأیید کرده باشد؛ ارسال ناموفق تا ۳ بار تکرار می‌شود.</p>
            <table className="w-full min-w-[680px] text-sm">
              <thead><Head cols={["زمان", "گیرنده", "موضوع", "وضعیت", "تلاش", "خطا"]} /></thead>
              <State status={mail.status} error={mail.error}>
                <tbody>
                  {mail.items.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-slate-500">رکوردی نیست.</td></tr>}
                  {mail.items.map((m) => (
                    <tr key={m.id} className="border-b border-slate-800/60">
                      <td className={`${th} whitespace-nowrap text-xs`}>{relTime(m.createdAt)}</td>
                      <td className={`${th} text-xs`} dir="ltr">{m.to}</td>
                      <td className={`${th} max-w-[260px] truncate text-xs text-slate-300`}>{m.subject}</td>
                      <td className={th}><Badge tone={MAIL_STATUS_TONE[m.status]}>{MAIL_STATUS_LABEL[m.status]}</Badge></td>
                      <td className={`${th} text-xs`}>{fa(m.attempts)}</td>
                      <td className={`${th} max-w-[240px] truncate text-[11px] text-slate-500`} title={m.error ?? ""}>{m.error ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </State>
            </table>
            <Pager meta={mail.meta} page={mail.page} setPage={mail.setPage} />
          </div>
        </div>
      </div>
    </div>
  );
}
