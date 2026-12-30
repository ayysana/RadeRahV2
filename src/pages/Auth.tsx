import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { toFaDigits, type OtpRequestResultDto } from "@raderah/shared";
import { fa } from "../lib/data";
import { ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useStore } from "../lib/store";
import { IcArrow, IcCheck, IcLogo, IcShield, IcSpark } from "../lib/ui";

/** نام موقتی که سرور به حساب تازه می‌دهد (هم‌نام PLACEHOLDER_NAME در apps/api) */
export const PLACEHOLDER_NAME = "دانش‌آموز جدید";

/* پوستهٔ مشترک صفحات ورود — همان چیدمان تأییدشده */
export function AuthShell({ children, title, sub }: { children: ReactNode; title: string; sub: ReactNode }) {
  return (
    <section className="dotgrid relative flex min-h-screen items-center overflow-hidden px-4 py-28">
      <div className="pointer-events-none absolute -left-32 top-20 h-96 w-96 rounded-full bg-turq/8 blur-3xl" />
      <div className="pointer-events-none absolute -right-24 bottom-10 h-80 w-80 rounded-full bg-saff/8 blur-3xl" />
      <svg className="pointer-events-none absolute inset-0 h-full w-full opacity-30" aria-hidden="true">
        <path className="dash-anim" d="M-40,200 C260,260 520,120 820,160 C1120,200 1280,90 1500,120" stroke="#2CC9BC" strokeWidth="2" fill="none" />
      </svg>
      <div className="relative mx-auto w-full max-w-md">
        <div className="mb-6 text-center">
          <Link to="/" className="inline-flex items-center gap-3">
            <IcLogo className="h-12 w-12" />
            <span className="font-display text-3xl text-slate-50">رَدِ راه</span>
          </Link>
        </div>
        <div className="rounded-2xl border border-slate-700 bg-ink2/90 p-7 shadow-2xl shadow-black/50 backdrop-blur-sm sm:p-8">
          <h1 className="font-display text-3xl text-slate-50">{title}</h1>
          <p className="mt-2 text-sm leading-7 text-slate-400">{sub}</p>
          {children}
        </div>
      </div>
    </section>
  );
}

/* جعبهٔ خطا — پیام سرور یا خطای محلی */
const ErrBox = ({ msg }: { msg: string }) => (
  <p role="alert" className="rounded-lg border border-coral/40 bg-coral/10 p-3 text-sm font-bold text-coral">
    {msg}
  </p>
);

/* شمارش معکوس تا مجاز شدن ارسال دوبارهٔ کد */
const useCountdown = (seconds: number, key: unknown) => {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    setLeft(seconds);
    if (!seconds) return;
    const t0 = Date.now();
    const id = setInterval(() => {
      const remain = Math.max(0, seconds - Math.floor((Date.now() - t0) / 1000));
      setLeft(remain);
      if (remain === 0) clearInterval(id);
    }, 500);
    return () => clearInterval(id);
  }, [seconds, key]);
  return left;
};

/** متن خطای API برای فرم‌ها (پیام سرور، یا پیام فیلد مشخص) */
const errText = (e: unknown, fallback = "درخواست انجام نشد؛ دوباره تلاش کن.") => {
  const err = e as ApiError;
  if (err?.retryAfterSeconds) return `${err.message} (${toFaDigits(Math.ceil(err.retryAfterSeconds))} ثانیه)`;
  const field = Object.values(err?.fieldErrors ?? {})[0];
  return field ?? err?.message ?? fallback;
};

/* ================= ورود دانش‌آموز با شمارهٔ موبایل و کد یک‌بارمصرف ================= */
type Step = "phone" | "code" | "name";

export function Login() {
  const { status, needsProfile, requestOtp, verifyOtp, completeProfile } = useAuth();
  const { toast } = useStore();
  const nav = useNavigate();
  const [step, setStep] = useState<Step>("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [resent, setResent] = useState<OtpRequestResultDto | null>(null);
  const resendLeft = useCountdown(resent?.resendAfterSeconds ?? 0, resent);

  /* حساب از قبل باز است؟ مستقیم به مقصد برو */
  useEffect(() => {
    if (status === "authenticated" && step !== "name") nav(needsProfile ? "/profile/complete" : "/dashboard", { replace: true });
  }, [status, step, needsProfile, nav]);

  const sendCode = async (e: FormEvent) => {
    e.preventDefault();
    setErr(""); setBusy(true);
    try {
      const r = await requestOtp(phone.trim());
      setResent(r);
      setStep("code");
    } catch (ex) { setErr(errText(ex)); }
    finally { setBusy(false); }
  };

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    setErr(""); setBusy(true);
    try {
      const r = await verifyOtp(phone.trim(), code);
      toast(`خوش آمدی، ${r.user.fullName} 👋`);
      if (r.needsProfile) setStep("name");
      else nav("/dashboard", { replace: true });
    } catch (ex) { setErr(errText(ex)); }
    finally { setBusy(false); }
  };

  const finish = async (e: FormEvent) => {
    e.preventDefault();
    setErr(""); setBusy(true);
    try {
      const u = await completeProfile(name.trim());
      toast(`خوش آمدی، ${u.fullName} 👋`);
      nav("/dashboard", { replace: true });
    } catch (ex) { setErr(errText(ex)); }
    finally { setBusy(false); }
  };

  return (
    <AuthShell
      title="ورود به حساب"
      sub={<>خوش برگشتی! ادامهٔ مسیر منتظرته. <span className="font-bold text-turq">داشبورد، دوره‌ها و کیف پولت</span> همین‌جاست.</>}
    >
      {step === "phone" && (
        <form onSubmit={sendCode} className="mt-6 space-y-4">
          {err && <ErrBox msg={err} />}
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold text-slate-400">شمارهٔ موبایل</span>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} className="inp" dir="ltr" inputMode="tel" autoComplete="tel" placeholder="۰۹۱۲۱۲۳۴۵۶۷" maxLength={20} required disabled={busy} />
          </label>
          <button type="submit" disabled={busy} className="btn-saff w-full justify-center py-3 text-base disabled:cursor-not-allowed disabled:opacity-60">
            {busy ? "در حال ارسال…" : "دریافت کد تایید"}
            <IcArrow className="h-5 w-5" />
          </button>
        </form>
      )}
      {step === "code" && (
        <form onSubmit={verify} className="mt-6 space-y-4">
          {err && <ErrBox msg={err} />}
          <p className="text-sm leading-7 text-slate-400">
            کد ۶ رقمی به <bdi dir="ltr" className="font-bold text-slate-100">{toFaDigits(phone)}</bdi> پیامک شد.
          </p>
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold text-slate-400">کد تایید</span>
            <input value={code} onChange={(e) => setCode(e.target.value)} className="inp text-center font-display text-2xl tracking-[0.4em]" dir="ltr" inputMode="numeric" autoComplete="one-time-code" placeholder="••••••" maxLength={6} required disabled={busy} autoFocus />
          </label>
          <button type="submit" disabled={busy || code.trim().length !== 6} className="btn-saff w-full justify-center py-3 text-base disabled:cursor-not-allowed disabled:opacity-60">
            {busy ? "در حال بررسی…" : "ورود"}
            <IcArrow className="h-5 w-5" />
          </button>
          <div className="flex items-center justify-between text-sm">
            <button type="button" onClick={() => { setErr(""); setStep("phone"); }} className="cursor-pointer font-bold text-slate-400 transition hover:text-slate-100">تغییر شماره</button>
            {resendLeft > 0 ? (
              <span className="font-bold text-slate-500">ارسال دوبارهٔ کد ({toFaDigits(resendLeft)})</span>
            ) : (
              <button type="button" onClick={sendCode} disabled={busy} className="cursor-pointer font-black text-turq transition hover:text-teal-300">ارسال دوبارهٔ کد</button>
            )}
          </div>
        </form>
      )}
      {step === "name" && (
        <form onSubmit={finish} className="mt-6 space-y-4">
          {err && <ErrBox msg={err} />}
          <p className="text-sm leading-7 text-slate-400">ورودت تأیید شد. فقط بگو چه صدایت کنیم؟</p>
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold text-slate-400">نام و نام خانوادگی</span>
            <input value={name} onChange={(e) => setName(e.target.value)} className="inp" placeholder="مثلاً نگار موسوی" required disabled={busy} autoFocus />
          </label>
          <button type="submit" disabled={busy || name.trim().length < 3} className="btn-saff w-full justify-center py-3 text-base disabled:cursor-not-allowed disabled:opacity-60">
            تکمیل و ورود
            <IcArrow className="h-5 w-5" />
          </button>
        </form>
      )}
      <div className="mt-5 border-t border-slate-800 pt-4 text-xs leading-6 text-slate-500">
        کد تایید فقط برای تو پیامک می‌شود و هر کد یک‌بار و تا ۲ دقیقه معتبر است.
        <br />
        کارمند رَدِ راه هستی؟ <Link to="/staff/login" className="font-black text-turq transition hover:text-teal-300">ورود کارمندان</Link>
      </div>
      <p className="mt-5 text-center text-sm text-slate-500">
        حساب نداری؟ <Link to="/signup" className="font-black text-turq transition hover:text-teal-300">رایگان بساز</Link>
      </p>
    </AuthShell>
  );
}

/* ================= ساخت حساب (همان ورود با کد؛ نام را همان‌جا می‌گیرد) ================= */
export function Signup() {
  const { status, needsProfile, requestOtp, verifyOtp, completeProfile } = useAuth();
  const { toast } = useStore();
  const nav = useNavigate();
  const [step, setStep] = useState<Step>("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [resent, setResent] = useState<OtpRequestResultDto | null>(null);
  const resendLeft = useCountdown(resent?.resendAfterSeconds ?? 0, resent);

  useEffect(() => {
    if (status === "authenticated" && step !== "name") nav(needsProfile ? "/profile/complete" : "/dashboard", { replace: true });
  }, [status, step, needsProfile, nav]);

  const sendCode = async (e: FormEvent) => {
    e.preventDefault();
    setErr(""); setBusy(true);
    try {
      setResent(await requestOtp(phone.trim()));
      setStep("code");
    } catch (ex) { setErr(errText(ex)); }
    finally { setBusy(false); }
  };

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    setErr(""); setBusy(true);
    try {
      const r = await verifyOtp(phone.trim(), code);
      if (r.needsProfile) setStep("name");
      else { toast(`خوش آمدی، ${r.user.fullName} 👋`); nav("/dashboard", { replace: true }); }
    } catch (ex) { setErr(errText(ex)); }
    finally { setBusy(false); }
  };

  const finish = async (e: FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 3) return setErr("اسمت را کامل بنویس (حداقل ۳ حرف).");
    setErr(""); setBusy(true);
    try {
      const u = await completeProfile(name.trim());
      toast(`حساب ساخته شد. خوش آمدی، ${u.fullName} 🎉`);
      nav("/dashboard", { replace: true });
    } catch (ex) { setErr(errText(ex)); }
    finally { setBusy(false); }
  };

  const { paymentConfig } = useStore();
  const bonus = paymentConfig?.welcomeBonusToman ?? 0;
  return (
    <AuthShell
      title="ساخت حساب رایگان"
      sub={
        bonus > 0
          ? <>همین حالا شروع کن و <span className="font-bold text-saff">{fa(bonus)} تومان هدیهٔ خوش‌آمدگویی</span> بگیر.</>
          : <>همین حالا شروع کن و به دوره‌ها و منابع آموزشی دسترسی بگیر.</>
      }
    >
      {step === "phone" && (
        <form onSubmit={sendCode} className="mt-6 space-y-4">
          {err && <ErrBox msg={err} />}
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold text-slate-400">شمارهٔ موبایل</span>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} className="inp" dir="ltr" inputMode="tel" autoComplete="tel" placeholder="۰۹۱۲۱۲۳۴۵۶۷" maxLength={20} required disabled={busy} />
          </label>
          <button type="submit" disabled={busy} className="btn-saff w-full justify-center py-3 text-base disabled:cursor-not-allowed disabled:opacity-60">
            {busy ? "در حال ارسال…" : "دریافت کد تایید"}
            <IcSpark className="h-5 w-5" />
          </button>
        </form>
      )}
      {step === "code" && (
        <form onSubmit={verify} className="mt-6 space-y-4">
          {err && <ErrBox msg={err} />}
          <p className="text-sm leading-7 text-slate-400">
            کد ۶ رقمی به <bdi dir="ltr" className="font-bold text-slate-100">{toFaDigits(phone)}</bdi> پیامک شد.
          </p>
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold text-slate-400">کد تایید</span>
            <input value={code} onChange={(e) => setCode(e.target.value)} className="inp text-center font-display text-2xl tracking-[0.4em]" dir="ltr" inputMode="numeric" autoComplete="one-time-code" placeholder="••••••" maxLength={6} required disabled={busy} autoFocus />
          </label>
          <button type="submit" disabled={busy || code.trim().length !== 6} className="btn-saff w-full justify-center py-3 text-base disabled:cursor-not-allowed disabled:opacity-60">
            {busy ? "در حال بررسی…" : "تایید"}
            <IcArrow className="h-5 w-5" />
          </button>
          <div className="flex items-center justify-between text-sm">
            <button type="button" onClick={() => { setErr(""); setStep("phone"); }} className="cursor-pointer font-bold text-slate-400 transition hover:text-slate-100">تغییر شماره</button>
            {resendLeft > 0 ? (
              <span className="font-bold text-slate-500">ارسال دوبارهٔ کد ({toFaDigits(resendLeft)})</span>
            ) : (
              <button type="button" onClick={sendCode} disabled={busy} className="cursor-pointer font-black text-turq transition hover:text-teal-300">ارسال دوبارهٔ کد</button>
            )}
          </div>
        </form>
      )}
      {step === "name" && (
        <form onSubmit={finish} className="mt-6 space-y-4">
          {err && <ErrBox msg={err} />}
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold text-slate-400">نام و نام خانوادگی</span>
            <input value={name} onChange={(e) => setName(e.target.value)} className="inp" placeholder="مثلاً نگار موسوی" required disabled={busy} autoFocus />
          </label>
          <button type="submit" disabled={busy || name.trim().length < 3} className="btn-saff w-full justify-center py-3 text-base disabled:cursor-not-allowed disabled:opacity-60">
            ساخت حساب
            <IcSpark className="h-5 w-5" />
          </button>
        </form>
      )}
      <ul className="mt-5 space-y-1.5 border-t border-slate-800 pt-4 text-xs text-slate-400">
        <li className="flex items-center gap-2"><IcCheck className="h-3.5 w-3.5 text-turq" /> دسترسی به دوره‌های تخصصی و منابع آموزشی</li>
        {bonus > 0 && (
          <li className="flex items-center gap-2"><IcCheck className="h-3.5 w-3.5 text-turq" /> {fa(bonus)} تومان اعتبار هدیه در کیف پول</li>
        )}
        <li className="flex items-center gap-2"><IcShield className="h-3.5 w-3.5 text-turq" /> شماره‌ات نزد ما محفوظ می‌ماند</li>
      </ul>
      <p className="mt-5 text-center text-sm text-slate-500">
        قبلاً ثبت‌نام کردی؟ <Link to="/login" className="font-black text-turq transition hover:text-teal-300">وارد شو</Link>
      </p>
    </AuthShell>
  );
}

/* ================= تکمیل نام برای حساب‌های واردشده با نام موقت ================= */
export function CompleteProfile() {
  const { user, status, needsProfile, completeProfile } = useAuth();
  const { toast } = useStore();
  const nav = useNavigate();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const placeholder = needsProfile || !user || user.fullName === PLACEHOLDER_NAME;

  useEffect(() => {
    if (user && name === "") setName(placeholder ? "" : user.fullName);
  }, [user, placeholder, name]);

  if (status === "loading") return null;
  if (!user) return <Navigate to="/login" replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(""); setBusy(true);
    try {
      const u = await completeProfile(name.trim());
      toast(`ممنون، ${u.fullName} 👋`);
      nav(user.role === "STUDENT" ? "/dashboard" : "/admin", { replace: true });
    } catch (ex) { setErr(errText(ex)); }
    finally { setBusy(false); }
  };

  return (
    <AuthShell title="تکمیل حساب" sub={<>یک قدم مونده: <span className="font-bold text-turq">چه صدایت کنیم؟</span></>}>
      <form onSubmit={submit} className="mt-6 space-y-4">
        {err && <ErrBox msg={err} />}
        <label className="block">
          <span className="mb-1.5 block text-xs font-bold text-slate-400">نام و نام خانوادگی</span>
          <input value={name} onChange={(e) => setName(e.target.value)} className="inp" placeholder="مثلاً نگار موسوی" required disabled={busy} autoFocus />
        </label>
        <button type="submit" disabled={busy || name.trim().length < 3} className="btn-saff w-full justify-center py-3 text-base disabled:cursor-not-allowed disabled:opacity-60">
          ذخیره
          <IcCheck className="h-5 w-5" />
        </button>
      </form>
    </AuthShell>
  );
}
