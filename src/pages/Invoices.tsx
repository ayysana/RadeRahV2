import { useCallback, useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { APP_NAME, type InvoiceDto } from "@raderah/shared";
import { fa, jDate, money } from "../lib/data";
import { useStore } from "../lib/store";
import { api } from "../lib/api";
import { INVOICE_KIND_LABEL } from "../lib/billing";
import { Crumbs, IcArrow, IcFile, Reveal } from "../lib/ui";

type Load = "loading" | "ready" | "error" | "notfound";

/** the learner's invoices (issued by the server after every successful payment) */
export function Invoices() {
  const { user, ready } = useStore();
  const nav = useNavigate();
  const [rows, setRows] = useState<InvoiceDto[]>([]);
  const [state, setState] = useState<Load>("loading");

  useEffect(() => {
    if (!ready || !user) return;
    setState("loading");
    api<InvoiceDto[]>("me/invoices?page=1&pageSize=50")
      .then((r) => { setRows(Array.isArray(r) ? r : []); setState("ready"); })
      .catch(() => setState("error"));
  }, [ready, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!ready) return null;
  if (!user) return <Navigate to="/login" replace />;

  return (
    <section className="dotgrid pb-24 pt-28">
      <div className="mx-auto max-w-4xl px-4 sm:px-6">
        <Reveal>
          <Crumbs items={[{ label: "داشبورد", to: "/dashboard" }, { label: "صورتحساب‌ها" }]} />
          <h1 className="mt-4 font-display text-3xl text-slate-50">صورتحساب‌ها</h1>
          <p className="mt-3 text-sm leading-7 text-slate-400">برای هر پرداخت موفق یک صورتحساب صادر می‌شود؛ می‌توانی چاپش کنی یا نگهش داری.</p>
          <button onClick={() => nav("/dashboard")} className="btn-ghost mt-5">بازگشت به داشبورد <IcArrow className="h-4 w-4" /></button>
        </Reveal>

        <Reveal delay={80}>
          <div className="mt-8 space-y-3">
            {state === "loading" && <p className="text-sm text-slate-500">در حال بارگذاری…</p>}
            {state === "error" && <p className="rounded-xl border border-coral/30 bg-ink2/70 p-6 text-sm text-coral">بارگذاری صورتحساب‌ها ممکن نشد؛ بعداً دوباره تلاش کن.</p>}
            {state === "ready" && rows.length === 0 && <p className="rounded-xl border border-dashed border-slate-700 p-10 text-center text-sm text-slate-500">هنوز صورتحسابی نداری؛ بعد از اولین پرداخت اینجا می‌بینی‌اش.</p>}
            {state === "ready" && rows.map((inv) => (
              <Link key={inv.id} to={`/me/invoices/${inv.id}`} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-ink2/70 p-5 transition hover:border-slate-600">
                <span className="flex items-center gap-3">
                  <IcFile className="h-6 w-6 text-saff" />
                  <span>
                    <span className="block text-sm font-black text-slate-100">{INVOICE_KIND_LABEL[inv.kind]} · صورتحساب شمارهٔ {fa(inv.no)}</span>
                    <span className="block text-[11px] text-slate-500">{jDate(Date.parse(inv.issuedAt))}</span>
                  </span>
                </span>
                <span className="font-display text-lg text-saff">{money(inv.amountToman)}</span>
              </Link>
            ))}
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/** printable invoice view */
export function InvoiceDetail() {
  const { id } = useParams();
  const { user, ready } = useStore();
  const nav = useNavigate();
  const [inv, setInv] = useState<InvoiceDto | null>(null);
  const [state, setState] = useState<Load>("loading");

  const load = useCallback(async () => {
    if (!id) { setState("notfound"); return; }
    setState("loading");
    try {
      setInv(await api<InvoiceDto>(`me/invoices/${encodeURIComponent(id)}`));
      setState("ready");
    } catch {
      setState("notfound");
    }
  }, [id]);

  useEffect(() => {
    if (ready && user) void load();
  }, [ready, user, load]);

  if (!ready) return null;
  if (!user) return <Navigate to="/login" replace />;

  return (
    <section className="dotgrid pb-24 pt-28 print:bg-white print:pt-4">
      <div className="mx-auto max-w-3xl px-4 sm:px-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2 print:hidden">
          <Crumbs items={[{ label: "داشبورد", to: "/dashboard" }, { label: "صورتحساب‌ها", to: "/me/invoices" }, { label: inv ? `شمارهٔ ${fa(inv.no)}` : "صورتحساب" }]} />
          <div className="flex gap-2">
            <button onClick={() => window.print()} className="btn-saff">چاپ صورتحساب</button>
            <button onClick={() => nav("/me/invoices")} className="btn-ghost">بازگشت</button>
          </div>
        </div>

        {state === "loading" && <p className="text-sm text-slate-500">در حال بارگذاری…</p>}
        {state === "notfound" && (
          <div className="rounded-2xl border border-saff/30 bg-ink2/70 p-8 text-center">
            <p className="font-display text-xl text-slate-100">صورتحسابی با این مشخصات پیدا نشد</p>
            <Link to="/me/invoices" className="btn-ghost mt-5">صورتحساب‌ها</Link>
          </div>
        )}
        {state === "ready" && inv && (
          <div dir="rtl" className="rounded-2xl border border-slate-800 bg-ink2/70 p-8 text-sm print:border-0 print:bg-white print:p-0">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-5 print:border-slate-400">
              <div>
                <p className="font-display text-2xl text-slate-50 print:text-black">{APP_NAME}</p>
                <p className="mt-1 text-xs text-slate-500 print:text-slate-700">صورتحساب فروش خدمات آموزشی</p>
              </div>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs">
                <dt className="text-slate-500 print:text-slate-700">شمارهٔ صورتحساب</dt><dd className="font-black text-saff print:text-black">{fa(inv.no)}</dd>
                <dt className="text-slate-500 print:text-slate-700">تاریخ صدور</dt><dd className="font-bold text-slate-200 print:text-black">{jDate(Date.parse(inv.issuedAt))}</dd>
                <dt className="text-slate-500 print:text-slate-700">نوع</dt><dd className="font-bold text-slate-200 print:text-black">{INVOICE_KIND_LABEL[inv.kind]}</dd>
              </dl>
            </div>

            <div className="mt-5 grid gap-1 text-xs">
              <p><span className="text-slate-500 print:text-slate-700">خریدار: </span><span className="font-bold text-slate-200 print:text-black">{inv.buyerName}</span></p>
              {inv.buyerPhone && <p dir="ltr" className="text-right"><span className="text-slate-500 print:text-slate-700">تلفن: </span><span className="font-bold text-slate-200 print:text-black">{inv.buyerPhone}</span></p>}
              {inv.orderId && <p><span className="text-slate-500 print:text-slate-700">شمارهٔ سفارش: </span><span dir="ltr" className="font-bold text-slate-200 print:text-black">{inv.orderId}</span></p>}
            </div>

            {inv.items && inv.items.length > 0 && (
              <div className="mt-5 overflow-x-auto print:overflow-visible">
              <table className="w-full border border-slate-800 text-xs print:border-slate-400">
                <thead className="bg-ink text-slate-400 print:bg-slate-100 print:text-slate-700">
                  <tr><th className="px-3 py-2 text-right font-bold">شرح</th><th className="px-3 py-2 text-left font-bold">مبلغ (تومان)</th></tr>
                </thead>
                <tbody>
                  {inv.items.map((it) => (
                    <tr key={it.courseId} className="border-t border-slate-800 print:border-slate-300">
                      <td className="px-3 py-2 text-right font-bold text-slate-200 print:text-black">{it.title}</td>
                      <td className="px-3 py-2 text-left text-slate-200 print:text-black">{fa(it.priceToman)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}

            <div className="mt-5 flex items-center justify-between border-t border-slate-800 pt-5 print:border-slate-400">
              <p className="text-xs text-slate-500 print:text-slate-700">مبلغ کل</p>
              <p className="font-display text-xl text-saff print:text-black">{money(inv.amountToman)}</p>
            </div>
            <p className="mt-5 text-[11px] leading-6 text-slate-600 print:text-slate-600">
              این صورتحساب پس از تأیید پرداخت توسط درگاه صادر شده است. برای پیگیری، شمارهٔ صورتحساب و شمارهٔ سفارش را به پشتیبانی بگو.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

