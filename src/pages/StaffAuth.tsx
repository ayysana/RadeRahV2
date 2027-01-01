/**
 * Staff (کارمندان) authentication pages — e-mail + password + mandatory TOTP, recovery codes and
 * the invitation acceptance/enrollment flow. Same approved AuthShell layout as the student pages.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { toFaDigits, type PrincipalDto, type StaffLoginResult } from "@raderah/shared";
import { ApiError, api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useStore } from "../lib/store";
import { IcArrow, IcShield } from "../lib/ui";
import { AuthShell } from "./Auth";

const ErrBox = ({ msg }: { msg: string }) => (
  <p role="alert" className="rounded-lg border border-coral/40 bg-coral/10 p-3 text-sm font-bold text-coral">
    {msg}
  </p>
);

const errText = (e: unknown, fallback = "درخواست انجام نشد؛ دوباره تلاش کن.") => {
  const err = e as ApiError;
  const field = Object.values(err?.fieldErrors ?? {})[0];
  if (field) return field;
  if (err?.code === "ACCOUNT_LOCKED" && err.retryAfterSeconds) return `${err.message} (حدود ${toFaDigits(Math.ceil(err.retryAfterSeconds / 60))} دقیقه)`;
  return err?.message ?? fallback;
};

/* ================= ورود کارمندان: رمز عبور ← کد یک‌بارمصرف یا کد بازیابی ================= */
type Method = "totp" | "recovery";

export function StaffLogin() {
  const { status, needsProfile, refresh } = useAuth();
  const { toast } = useStore();
  const nav = useNavigate();
  const [step, setStep] = useState<"password" | "code">("password");
  const [email, setEmail] = useState("");
  const [pass, setPass] = useState("");
  const [method, setMethod] = useState<Method>("totp");
  const [code, setCode] = useState("");
  const [ticket, setTicket] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  /* نشست کارمندی باز است؟ برو پنل */
  useEffect(() => {
    if (status === "authenticated") nav(needsProfile ? "/profile/complete" : "/admin", { replace: true });
  }, [status, needsProfile, nav]);

  const submitPassword = async (e: FormEvent) => {
    e.preventDefault();
    setErr(""); setBusy(true);
    try {
      const r = await api<StaffLoginResult>("staff/auth/login", { method: "POST", body: { email: email.trim(), password: pass } });
      setTicket(r.ticket);
      setStep("code");
      if ("enrollmentRequired" in r) {
        /* حساب هنوز برنامهٔ احراز هویت ندارد → همان‌جا تنظیم می‌شود */
        nav(`/staff/accept?ticket=${encodeURIComponent(r.ticket)}`);
      }
    } catch (ex) { setErr(errText(ex)); }
    finally { setBusy(false); }
  };

  const submitCode = async (e: FormEvent) => {
    e.preventDefault();
    setErr(""); setBusy(true);
    try {
      const r = await api<{ user: PrincipalDto; recoveryCodesLeft?: number }>(
        `staff/auth/${method === "totp" ? "mfa" : "recovery"}`,
        { method: "POST", body: { ticket, code: code.trim() } },
      );
      await refresh();
      toast(`خوش آمدی، ${r.user.fullName} 👋`);
      if ((r.recoveryCodesLeft ?? 99) <= 3) toast(`فقط ${toFaDigits(r.recoveryCodesLeft!)} کد بازیابی داری؛ در تنظیمات چند تا جدید بساز.`, "info");
      nav("/admin", { replace: true });
    } catch (ex) { setErr(errText(ex)); }
    finally { setBusy(false); }
  };

  return (
    <AuthShell
      title="ورود کارمندان"
      sub={<>اینجا <span className="font-bold text-turq">تیم رَدِ راه</span> وارد می‌شود؛ حساب دعوت‌نامهٔ مدیریت را دارد.</>}
    >
      {step === "password" && (
        <form onSubmit={submitPassword} className="mt-6 space-y-4">
          {err && <ErrBox msg={err} />}
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold text-slate-400">ایمیل</span>
            <input value={email} onChange={(e) => setEmail(e.target.value)} className="inp" dir="ltr" placeholder="you@email.com" autoComplete="username" required disabled={busy} />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold text-slate-400">رمز عبور</span>
            <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} className="inp" dir="ltr" placeholder="••••••••" autoComplete="current-password" required disabled={busy} />
          </label>
          <button type="submit" disabled={busy} className="btn-saff w-full justify-center py-3 text-base disabled:cursor-not-allowed disabled:opacity-60">
            {busy ? "در حال بررسی…" : "ادامه"}
            <IcArrow className="h-5 w-5" />
          </button>
        </form>
      )}
      {step === "code" && (
        <form onSubmit={submitCode} className="mt-6 space-y-4">
          {err && <ErrBox msg={err} />}
          <p className="text-sm leading-7 text-slate-400">
            رمز عبور درست بود. حالا <span className="font-bold text-turq">کد یک‌بارمصرف</span> برنامهٔ احراز هویتت را وارد کن.
          </p>
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold text-slate-400">{method === "totp" ? "کد یک‌بارمصرف (۶ رقم)" : "کد بازیابی"}</span>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className={`inp ${method === "totp" ? "text-center font-display text-2xl tracking-[0.4em]" : "font-mono"}`}
              dir="ltr"
              autoComplete="one-time-code"
              placeholder={method === "totp" ? "••••••" : "XXXXX-XXXXX"}
              maxLength={method === "totp" ? 6 : 24}
              required
              disabled={busy}
              autoFocus
            />
          </label>
          <button type="submit" disabled={busy || code.trim().length < 6} className="btn-saff w-full justify-center py-3 text-base disabled:cursor-not-allowed disabled:opacity-60">
            {busy ? "در حال بررسی…" : "ورود"}
            <IcArrow className="h-5 w-5" />
          </button>
          <div className="flex items-center justify-between text-sm">
            <button type="button" onClick={() => { setErr(""); setCode(""); setStep("password"); }} className="cursor-pointer font-bold text-slate-400 transition hover:text-slate-100">بازگشت</button>
            <button
              type="button"
              onClick={() => { setMethod((m) => (m === "totp" ? "recovery" : "totp")); setCode(""); setErr(""); }}
              className="cursor-pointer font-black text-turq transition hover:text-teal-300"
            >
              {method === "totp" ? "گوشی دم نیست؟ کد بازیابی" : "کد یک‌بارمصرف"}
            </button>
          </div>
        </form>
      )}
      <div className="mt-5 border-t border-slate-800 pt-4 text-xs leading-6 text-slate-500">
        کارمند رَدِ راه هستی و دعوت‌نامه گرفتی؟ <Link to="/staff/accept" className="font-black text-turq transition hover:text-teal-300">فعال‌سازی حساب</Link>
      </div>
      <p className="mt-5 text-center text-sm text-slate-500">
        دانش‌آموزی؟ <Link to="/login" className="font-black text-turq transition hover:text-teal-300">ورود با شمارهٔ موبایل</Link>
      </p>
    </AuthShell>
  );
}

/* ================= پذیرش دعوت‌نامه و تنظیم احراز هویت دو مرحله‌ای ================= */
type SetupStep = "password" | "enroll" | "confirm" | "recovery";

export function StaffAccept() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const token = params.get("token") ?? "";
  const presetTicket = params.get("ticket") ?? "";
  const { refresh } = useAuth();
  const { toast } = useStore();
  const [step, setStep] = useState<SetupStep>(presetTicket ? "enroll" : "password");
  const [ticket, setTicket] = useState(presetTicket);
  const [pass, setPass] = useState("");
  const [pass2, setPass2] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [secret, setSecret] = useState("");
  const [qr, setQr] = useState("");
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const passwordOk = pass.length >= 10 && /[A-Za-z]/.test(pass) && /\d/.test(pass);

  const loadSecret = useCallback(async (ticketValue: string) => {
    const r = await api<{ secret: string; otpauthUri: string; email: string }>("staff/auth/enroll", { method: "POST", body: { ticket: ticketValue } });
    setSecret(r.secret);
    setEmail(r.email);
    /* بارگذاری تنبل کتابخانهٔ QR (فقط همین صفحه به آن نیاز دارد) */
    const { toDataURL } = await import("qrcode");
    setQr(await toDataURL(r.otpauthUri, { margin: 1, width: 220, color: { dark: "#0f172a", light: "#ffffff" } }));
  }, []);

  const initializedTicket = useRef("");
  useEffect(() => {
    if (!presetTicket || initializedTicket.current === presetTicket) return;
    initializedTicket.current = presetTicket;
    setBusy(true);
    void loadSecret(presetTicket).catch((ex: unknown) => setErr(errText(ex))).finally(() => setBusy(false));
  }, [presetTicket, loadSecret]);

  const submitPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (pass !== pass2) return setErr("تکرار رمز عبور یکسان نیست.");
    setErr(""); setBusy(true);
    try {
      const r = await api<{ enrollmentRequired: true; ticket: string }>("staff/auth/accept-invitation", { method: "POST", body: { token, password: pass, fullName: name.trim() || undefined } });
      setTicket(r.ticket);
      await loadSecret(r.ticket);
      setStep("enroll");
    } catch (ex) { setErr(errText(ex)); }
    finally { setBusy(false); }
  };

  const submitConfirm = async (e: FormEvent) => {
    e.preventDefault();
    setErr(""); setBusy(true);
    try {
      const r = await api<{ recoveryCodes: string[] }>("staff/auth/enroll/confirm", { method: "POST", body: { ticket, code } });
      setCodes(r.recoveryCodes);
      setStep("recovery");
    } catch (ex) { setErr(errText(ex)); }
    finally { setBusy(false); }
  };

  const finish = async () => {
    await refresh();
    toast("حساب کارمندی فعال شد. خوش آمدی!");
    nav("/admin", { replace: true });
  };

  const copyCodes = async () => {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      toast("کدهای بازیابی کپی شدند.");
    } catch {
      toast("کپی خودکار ممکن نبود؛ دستی کپی کن.", "err");
    }
  };

  if (!token && !presetTicket) {
    return (
      <AuthShell title="فعال‌سازی حساب" sub="برای فعال‌سازی، لینک دعوت‌نامهٔ ارسالی را در همین مرورگر باز کن.">
        <p className="mt-6 text-sm leading-7 text-slate-400">
          دعوت‌نامه در ایمیلت است. اگر به این صفحه با لینک دعوت رسیده‌ای ولی این پیام را می‌بینی، لینک ناقص کپی شده است.
        </p>
        <p className="mt-5 text-center text-sm text-slate-500">
          قبلاً حساب ساختی؟ <Link to="/staff/login" className="font-black text-turq transition hover:text-teal-300">ورود کارمندان</Link>
        </p>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title={step === "password" ? "فعال‌سازی حساب کارمندی" : step === "recovery" ? "کدهای بازیابی" : "احراز هویت دو مرحله‌ای"}
      sub={
        step === "password" ? <>خوش آمدی! اولین قدم: <span className="font-bold text-saff">رمز عبور خودت را انتخاب کن.</span></> :
        step === "recovery" ? <>این کدها <span className="font-bold text-coral">فقط یک‌بار</span> نمایش داده می‌شوند.</> :
        <>گام دوم: <span className="font-bold text-turq">برنامهٔ احراز هویت</span> را وصل کن.</>
      }
    >
      {step === "password" && (
        <form onSubmit={submitPassword} className="mt-6 space-y-4">
          {err && <ErrBox msg={err} />}
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold text-slate-400">نام و نام خانوادگی (اختیاری)</span>
            <input value={name} onChange={(e) => setName(e.target.value)} className="inp" placeholder="مثلاً سارا احمدی" disabled={busy} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">رمز عبور</span>
              <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} className="inp" dir="ltr" autoComplete="new-password" required disabled={busy} />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">تکرار رمز</span>
              <input type="password" value={pass2} onChange={(e) => setPass2(e.target.value)} className="inp" dir="ltr" autoComplete="new-password" required disabled={busy} />
            </label>
          </div>
          <p className="text-xs text-slate-500">حداقل ۱۰ کاراکتر، با حروف و رقم.</p>
          <button type="submit" disabled={busy || !passwordOk || pass !== pass2} className="btn-saff w-full justify-center py-3 text-base disabled:cursor-not-allowed disabled:opacity-60">
            {busy ? "در حال ثبت…" : "ادامه"}
            <IcArrow className="h-5 w-5" />
          </button>
        </form>
      )}

      {step === "enroll" && (
        <form onSubmit={submitConfirm} className="mt-6 space-y-4">
          {err && <ErrBox msg={err} />}
          <p className="text-sm leading-7 text-slate-400">
            برنامهٔ احراز هویت (مثل Google Authenticator یا Aegis) را باز کن و کد QR را اسکن کن. برنامه داری نمی‌توانی اسکن کنی؟ این کلید را دستی وارد کن:
          </p>
          <div className="flex items-center gap-4 rounded-xl border border-slate-800 bg-ink p-4">
            {qr ? <img src={qr} alt="کد QR احراز هویت" width={140} height={140} className="h-35 w-35 rounded-lg bg-white p-1" /> : <span className="text-xs text-slate-500">در حال ساخت کد QR…</span>}
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-slate-400">حساب: <span dir="ltr" className="text-slate-200">{email}</span></p>
              <code className="mt-2 block break-all rounded-lg bg-slate-900 p-2 text-left text-xs text-teal-200" dir="ltr">{secret}</code>
            </div>
          </div>
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold text-slate-400">کد ۶ رقمی برنامهٔ احراز هویت</span>
            <input value={code} onChange={(e) => setCode(e.target.value)} className="inp text-center font-display text-2xl tracking-[0.4em]" dir="ltr" inputMode="numeric" autoComplete="one-time-code" placeholder="••••••" maxLength={6} required disabled={busy} autoFocus />
          </label>
          <button type="submit" disabled={busy || code.trim().length !== 6} className="btn-saff w-full justify-center py-3 text-base disabled:cursor-not-allowed disabled:opacity-60">
            {busy ? "در حال بررسی…" : "تایید و فعال‌سازی"}
            <IcShield className="h-5 w-5" />
          </button>
        </form>
      )}

      {step === "recovery" && (
        <div className="mt-6 space-y-4">
          <p className="text-sm leading-7 text-slate-400">
            اگر گوشی‌ات گم شود، با هر یک از این کدها می‌توانی وارد شوی؛ هر کد فقط یک‌بار کار می‌کند. همین حالا در جای امن ذخیره‌شان کن.
          </p>
          <ul className="grid grid-cols-2 gap-2 rounded-xl border border-slate-800 bg-ink p-3" dir="ltr">
            {codes.map((c) => (
              <li key={c} className="rounded-lg bg-slate-900 px-3 py-1.5 text-center text-sm font-bold text-teal-200">{c}</li>
            ))}
          </ul>
          <div className="flex gap-2">
            <button type="button" onClick={copyCodes} className="btn-ghost flex-1 justify-center text-sm">کپی همه</button>
            <button
              type="button"
              onClick={finish}
              disabled={!saved}
              className="btn-saff flex-1 justify-center text-sm disabled:cursor-not-allowed disabled:opacity-60"
            >
              ورود به پنل
              <IcArrow className="h-4 w-4" />
            </button>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-300">
            <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="h-4 w-4 accent-turq" />
            کدها را در جای امن ذخیره کردم
          </label>
        </div>
      )}
    </AuthShell>
  );
}
