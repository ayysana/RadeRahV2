import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import type { PaymentInitiatedDto } from "@raderah/shared";
import { coursePath } from "../lib/courses";
import { fa, money } from "../lib/data";
import { useStore } from "../lib/store";
import { safeUrl } from "../lib/safeUrl";
import { api } from "../lib/api";
import { Crumbs, IcArrow, IcCard, IcCheck, IcLock, IcShield, IcWallet, OpenBadge, Reveal } from "../lib/ui";

/**
 * Checkout for a priced course (Phase 5): pay with the wallet balance or through the active
 * gateway. Every number shown here comes from the server; the payment status is never decided
 * on the client — the wallet path answers from the API and the gateway path continues on the
 * gateway's page and ends at `/pay/result`.
 */
export default function Checkout() {
  const [params] = useSearchParams();
  const courseId = params.get("course");
  const nav = useNavigate();
  const { user, ready, courses, getMajor, getCat, wallet, paymentConfig, createOrder, payWithWallet, refreshWallet, toast } = useStore();
  const [busy, setBusy] = useState<null | "wallet" | "gateway">(null);
  const [message, setMessage] = useState<string | null>(null);
  const [orderTotal, setOrderTotal] = useState<number | null>(null);

  const course = courses.find((c) => c.id === courseId);
  const major = getMajor(course?.majorId);
  const cat = getCat(major, course?.catId);

  // read the balance once per course/session (store callbacks change identity every render)
  useEffect(() => {
    void refreshWallet();
  }, [courseId, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!ready) return null;
  if (!user) return <Navigate to="/login" replace />;

  const balance = wallet?.balanceToman ?? 0;
  const price = orderTotal ?? course?.price ?? 0;
  const onlineOff = !!paymentConfig && !paymentConfig.provider;
  const shortfall = price - balance;

  const order = async () => {
    if (!course) return null;
    const res = await createOrder([course.id]);
    if (typeof res === "string") throw new Error(res);
    setOrderTotal(res.order.totalToman);
    return res.order;
  };

  const payWithTheWallet = async () => {
    setBusy("wallet");
    setMessage(null);
    try {
      const created = await order();
      if (!created) return;
      const res = await payWithWallet(created.id);
      if (typeof res === "string") { setMessage(res); return; }
      toast("پرداخت انجام شد؛ دوره فعال شد. 🎓");
      nav(`${coursePath(course!)}/watch`);
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const payThroughGateway = async () => {
    setBusy("gateway");
    setMessage(null);
    try {
      const created = await order();
      if (!created) return;
      // the amount is fixed server-side (order total); we only forward to the gateway's page
      const res = await api<PaymentInitiatedDto>("payments", { method: "POST", body: { purpose: "ORDER", orderId: created.id } });
      if (!res.payUrl) throw new Error("درگاه پیوند پرداخت نداد؛ دوباره تلاش کن.");
      const payUrl = safeUrl(res.payUrl); // http(s) only — never a scheme the site does not trust
      if (!payUrl) throw new Error("پیوند درگاه نامعتبر است؛ با پشتیبانی تماس بگیر.");
      window.location.assign(payUrl);
    } catch (e) {
      const err = e as { message?: string };
      setMessage(err.message ?? "اتصال به درگاه ممکن نشد.");
      setBusy(null);
    }
  };

  if (!course) {
    return (
      <section className="dotgrid pb-24 pt-28">
        <div className="mx-auto max-w-3xl px-4 sm:px-6">
          <div className="rounded-2xl border border-saff/30 bg-ink2/70 p-10 text-center">
            <p className="font-display text-xl text-slate-100">دوره‌ای برای پرداخت پیدا نشد</p>
            <p className="mt-2 text-sm leading-7 text-slate-400">لینک ناقص است یا این دوره دیگر فروخته نمی‌شود.</p>
            <Link to="/courses" className="btn-saff mt-5">دوره‌ها</Link>
          </div>
        </div>
      </section>
    );
  }
  if (course.price <= 0) return <Navigate to={coursePath(course)} replace />;

  return (
    <>
      <section className="dotgrid relative overflow-hidden pb-10 pt-28">
        <div className="pointer-events-none absolute -left-24 top-0 h-80 w-80 rounded-full bg-saff/8 blur-3xl" />
        <div className="relative mx-auto max-w-7xl px-4 sm:px-6">
          <Reveal>
            {major && cat ? (
              <Crumbs items={[{ label: "دوره‌ها", to: "/courses" }, { label: major.title, to: `/courses/${major.id}` }, { label: cat.title, to: `/courses/${major.id}/${cat.slug}` }, { label: course.title, to: coursePath(course) }, { label: "پرداخت" }]} />
            ) : (
              <Crumbs items={[{ label: "داشبورد", to: "/dashboard" }, { label: "پرداخت" }]} />
            )}
            <h1 className="mt-4 font-display text-3xl leading-tight text-slate-50 sm:text-4xl">پرداخت و ثبت‌نام</h1>
            <p className="mt-3 text-sm leading-7 text-slate-400">
              مبلغ و وضعیت هر مرحله را سرور تعیین می‌کند؛ پرداخت فقط وقتی کامل می‌شود که بانک یا کیف پولت تأییدش کند.
            </p>
          </Reveal>
        </div>
      </section>

      <section className="pb-24">
        <div className="mx-auto grid max-w-7xl gap-8 px-4 sm:px-6 lg:grid-cols-[minmax(0,1fr)_380px]">
          <Reveal>
            <div className="rounded-2xl border border-slate-800 bg-ink2/70 p-6 sm:p-8">
              <div className="flex flex-wrap items-center gap-2.5">
                <OpenBadge />
                <span className="rounded-full border border-slate-700 bg-ink px-3 py-1 text-[11px] font-bold text-slate-300">{course.provider}</span>
              </div>
              <h2 className="mt-4 font-display text-2xl text-slate-50">{course.title}</h2>
              <p className="mt-2 text-sm text-slate-400">مدرس: {course.instructor} · {fa(course.hours)} ساعت · {course.platform}</p>

              <dl className="mt-6 divide-y divide-slate-800 border-y border-slate-800 text-sm">
                <div className="flex items-center justify-between py-3"><dt className="text-slate-400">هزینهٔ دوره</dt><dd className="font-black text-slate-100">{money(price)}</dd></div>
                <div className="flex items-center justify-between py-3"><dt className="text-slate-400">موجودی کیف پول</dt><dd className="font-bold text-slate-200">{wallet ? money(balance) : "…"}</dd></div>
                <div className="flex items-center justify-between py-3">
                  <dt className="text-slate-400">بهای پرداختی</dt>
                  <dd className="font-display text-xl text-saff">{money(price)}</dd>
                </div>
              </dl>
              <p className="mt-4 text-xs leading-6 text-slate-500">
                {wallet && shortfall > 0
                  ? `برای پرداخت با کیف پول ${money(shortfall)} کم داری؛ می‌توانی اول شارژ کنی یا همین‌جا آنلاین پرداخت کنی.`
                  : "با موجودی فعلی کیف پول می‌توانی همین‌جا پرداخت کنی."}
              </p>
              <Link to={coursePath(course)} className="btn-ghost mt-5">بازگشت به صفحهٔ دوره <IcArrow className="h-4 w-4" /></Link>
            </div>
          </Reveal>

          <Reveal delay={80}>
            <div className="space-y-4">
              {message && (
                <p role="alert" className="rounded-xl border border-coral/40 bg-coral/10 p-4 text-sm leading-7 text-coral">{message}</p>
              )}

              <div className="rounded-2xl border border-turq/30 bg-ink2/70 p-5">
                <p className="flex items-center gap-2 font-display text-lg text-slate-100"><IcWallet className="h-5 w-5 text-turq" /> کیف پول رَدِ راه</p>
                <p className="mt-2 text-xs leading-6 text-slate-500">کل مبلغ یک‌جا از موجودی حساب کم می‌شود و بلافاصله ثبت‌نامت فعال می‌شود.</p>
                <button
                  onClick={() => void payWithTheWallet()}
                  disabled={busy !== null || !wallet || shortfall > 0}
                  className="btn-turq mt-4 w-full justify-center py-3 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {busy === "wallet" ? "در حال پرداخت…" : shortfall > 0 ? `پرداخت با کیف پول (${money(shortfall)} کم داری)` : "پرداخت با کیف پول"}
                </button>
                <Link to="/dashboard" className="mt-3 block cursor-pointer text-center text-xs font-black text-turq hover:text-teal-300">شارژ کیف پول از داشبورد ←</Link>
              </div>

              <div className="rounded-2xl border border-slate-800 bg-ink2/70 p-5">
                <p className="flex items-center gap-2 font-display text-lg text-slate-100"><IcCard className="h-5 w-5 text-saff" /> پرداخت آنلاین{paymentConfig?.provider ? ` (${paymentConfig.provider === "zarinpal" ? "زرین‌پال" : "آیدی‌پی"})` : ""}</p>
                <p className="mt-2 text-xs leading-6 text-slate-500">
                  {paymentConfig?.sandbox
                    ? "این سایت با درگاه آزمایشی کار می‌کند؛ هیچ پول واقعی جابه‌جا نمی‌شود."
                    : "پرداخت روی صفحهٔ امن درگاه انجام می‌شود و بعد از تأیید بانک به همین سایت برمی‌گردی."}
                </p>
                <button
                  onClick={() => void payThroughGateway()}
                  disabled={busy !== null || onlineOff || !paymentConfig}
                  className="btn-saff mt-4 w-full justify-center py-3 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {busy === "gateway" ? "در حال اتصال به درگاه…" : onlineOff ? "پرداخت آنلاین فعلاً فعال نیست" : "پرداخت آنلاین"}
                </button>
                {onlineOff && <p className="mt-3 text-xs leading-6 text-slate-500">اگر کیف پولت کافی نیست، با پشتیبانی تماس بگیر تا موجودی را افزایش بدهی.</p>}
              </div>

              <div className="rounded-2xl border border-slate-800 bg-ink2/70 p-5 text-xs leading-6 text-slate-400">
                <p className="flex items-center gap-2 font-black text-slate-200"><IcShield className="h-4 w-4 text-turq" /> امنیت پرداخت</p>
                <p className="mt-2 flex items-start gap-2"><IcLock className="mt-1 h-4 w-4 shrink-0" /> مبلغ پرداخت را سرور از سفارش می‌خواند و نتیجه را فقط از درگاه می‌پذیرد.</p>
                <p className="mt-1 flex items-start gap-2"><IcCheck className="mt-1 h-4 w-4 shrink-0" /> اگر پرداخت نیمه‌کاره بماند، سیستم خودش دوباره از درگاه می‌پرسد.</p>
              </div>
            </div>
          </Reveal>
        </div>
      </section>
    </>
  );
}

