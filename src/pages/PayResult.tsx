import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { PaymentDto } from "@raderah/shared";
import { money } from "../lib/data";
import { useStore } from "../lib/store";
import { api } from "../lib/api";
import { PAYMENT_LABEL, gatewayLabel, paymentTitle } from "../lib/billing";
import { Crumbs, IcArrow, IcCheck, IcShield, Reveal } from "../lib/ui";

type View = "loading" | "paid" | "pending" | "failed" | "notfound";

/**
 * Where the gateway sends the learner back to. This page never decides anything: it reads the
 * status the server verified with the gateway and shows it — including "still waiting".
 */
export default function PayResult() {
  const [params] = useSearchParams();
  const paymentId = params.get("p");
  const error = params.get("error");
  const { user, ready, refreshWallet, refreshEnrollments } = useStore();
  const [payment, setPayment] = useState<PaymentDto | null>(null);
  const [view, setView] = useState<View>(error ? "notfound" : "loading");
  const [message, setMessage] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  // one request per payment id (store callbacks change identity on every store render, so
  // they must not be dependencies of the loader — see the separate refresh effect below)
  useEffect(() => {
    if (!ready || !user || !paymentId || error) return;
    let cancelled = false;
    setView("loading");
    api<PaymentDto>(`payments/${encodeURIComponent(paymentId)}`)
      .then((p) => {
        if (cancelled) return;
        setPayment(p);
        setView(p.status === "PAID" ? "paid" : p.status === "PENDING" ? "pending" : "failed");
      })
      .catch(() => {
        if (!cancelled) setView("notfound");
      });
    return () => {
      cancelled = true;
    };
  }, [ready, user?.id, paymentId, error]); // eslint-disable-line react-hooks/exhaustive-deps

  // once a payment turns out PAID, the local view of wallet/enrolments catches up
  useEffect(() => {
    if (view !== "paid") return;
    void refreshWallet();
    void refreshEnrollments();
  }, [view]); // eslint-disable-line react-hooks/exhaustive-deps

  const checkAgain = async () => {
    if (!paymentId) return;
    setChecking(true);
    setMessage(null);
    try {
      const p = await api<PaymentDto>(`payments/${encodeURIComponent(paymentId)}/check`, { method: "POST", body: {} });
      setPayment(p);
      setView(p.status === "PAID" ? "paid" : p.status === "PENDING" ? "pending" : "failed");
    } catch (e) {
      setMessage((e as { message?: string }).message ?? "بررسی ممکن نشد؛ کمی بعد دوباره تلاش کن.");
    } finally {
      setChecking(false);
    }
  };

  const title = payment ? paymentTitle(payment) : "";

  return (
    <section className="dotgrid pb-24 pt-28">
      <div className="mx-auto max-w-2xl px-4 sm:px-6">
        <Reveal>
          <Crumbs items={[{ label: "خانه", to: "/" }, { label: "داشبورد", to: "/dashboard" }, { label: "نتیجهٔ پرداخت" }]} />
          <div className="mt-6 rounded-2xl border border-slate-800 bg-ink2/70 p-8 text-center">
            {view === "loading" && <p className="text-sm leading-7 text-slate-400">در حال دریافت وضعیت از سرور…</p>}

            {!user && ready && view !== "paid" && (
              <div>
                <p className="font-display text-xl text-slate-100">برای دیدن نتیجهٔ پرداخت وارد حساب شو</p>
                <p className="mt-2 text-sm leading-7 text-slate-400">اگر پرداخت کامل شده باشد، بعد از ورود، موجودی کیف پول یا دوره‌هایت را در داشبورد می‌بینی.</p>
                <Link to="/login" className="btn-saff mt-5">ورود</Link>
              </div>
            )}

            {user && view === "paid" && payment && (
              <div>
                <p className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-turq/15 text-turq"><IcCheck className="h-8 w-8" /></p>
                <p className="mt-4 font-display text-2xl text-slate-50">پرداختت تأیید شد</p>
                <p className="mt-2 text-sm leading-7 text-slate-400">
                  {payment.purpose === "WALLET_TOPUP"
                    ? `${money(payment.amountToman)} به کیف پولت اضافه شد.`
                    : `${title} (${money(payment.amountToman)}) پرداخت شد و دوره‌هایت فعال شدند.`}
                </p>
                <p className="mt-2 text-xs text-slate-500">درگاه: {gatewayLabel(payment.gateway)} · شمارهٔ تراکنش: {payment.reference ?? "—"} · {PAYMENT_LABEL[payment.status]}</p>
                <div className="mt-6 flex flex-wrap justify-center gap-2">
                  <Link to="/dashboard" className="btn-saff">داشبورد <IcArrow className="h-4 w-4" /></Link>
                  <Link to="/me/invoices" className="btn-ghost">صورتحساب‌ها</Link>
                </div>
              </div>
            )}

            {user && view === "pending" && payment && (
              <div>
                <p className="font-display text-xl text-slate-100">درگاه هنوز پرداخت را تأیید نکرده</p>
                <p className="mt-2 text-sm leading-7 text-slate-400">
                  {paymentTitle(payment)} به مبلغ {money(payment.amountToman)} در حال بررسی است. اگر پولی از حسابت کم شده باشد نگران نباش؛ سیستم هر دقیقه دوباره از درگاه می‌پرسد و بعد از تأیید، خودش حسابت را به‌روز می‌کند.
                </p>
                {message && <p role="alert" className="mt-3 text-sm text-coral">{message}</p>}
                <div className="mt-6 flex flex-wrap justify-center gap-2">
                  <button onClick={() => void checkAgain()} disabled={checking} className="btn-turq disabled:opacity-60">{checking ? "در حال بررسی…" : "بررسی دوباره"}</button>
                  <Link to="/dashboard" className="btn-ghost">داشبورد</Link>
                </div>
              </div>
            )}

            {user && view === "failed" && payment && (
              <div>
                <p className="font-display text-xl text-slate-100">پرداخت کامل نشد</p>
                <p className="mt-2 text-sm leading-7 text-slate-400">
                  {paymentTitle(payment)} به مبلغ {money(payment.amountToman)} از سمت درگاه تأیید نشد{payment.failureReason ? ` (${payment.failureReason})` : ""}. اگر پولی کم شده و برنگشته، با پشتیبانی تماس بگیر.
                </p>
                <div className="mt-6 flex flex-wrap justify-center gap-2">
                  {payment.purpose === "ORDER" && <Link to="/courses" className="btn-saff">بازگشت به دوره‌ها</Link>}
                  {payment.purpose === "WALLET_TOPUP" && <Link to="/dashboard" className="btn-saff">شارژ دوبارهٔ کیف پول</Link>}
                  <Link to="/dashboard" className="btn-ghost">داشبورد</Link>
                </div>
              </div>
            )}

            {view === "notfound" && (
              <div>
                <p className="font-display text-xl text-slate-100">پرداختی با این مشخصات پیدا نشد</p>
                <p className="mt-2 text-sm leading-7 text-slate-400">لینک کامل نیست یا متعلق به حساب دیگری است. اگر پولی کم شده، در داشبورد یا با پشتیبانی پیگیری کن.</p>
                <Link to="/dashboard" className="btn-ghost mt-5">داشبورد</Link>
              </div>
            )}

            <p className="mt-6 flex items-center justify-center gap-2 text-[11px] text-slate-600"><IcShield className="h-3.5 w-3.5" /> این وضعیت را سرور با استعلام از درگاه تأیید کرده است.</p>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
