import { Component, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { useStore } from "../lib/store";
import { useAuth } from "../lib/auth";
import { api } from "../lib/api";
import { mailto, useSiteSettings } from "../lib/site";
import { CONTACT_INFO, money, fa } from "../lib/data";
import { Avatar, IcBell, IcCheck, IcLogo, IcMenu, IcMsg, IcOut, IcWallet, IcX } from "../lib/ui";

const NAV = [
  { to: "/", label: "خانه" },
  { to: "/courses", label: "دوره‌های تخصصی" },
  { to: "/auto", label: "دوره‌های خودرو" },
  { to: "/learn", label: "فایل‌ها و مطالب" },
  { to: "/seminars", label: "معرفی رشته‌ها" },
  { to: "/contact", label: "ارتباط با ما" },
];

function ScrollToTop() {
  const { pathname } = useLocation();
  /* قبل از paintِ صفحهٔ جدید، اسکرول را ریست کن تا صفحهٔ تازه همیشه از بالا دیده شود */
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

/* اگر صفحه‌ای هنگام ناوبری خطا داد، به‌جای صفحهٔ سفید، پیام خطا نشان بده */
class ErrorBoundary extends Component<{ children: ReactNode }, { err: boolean }> {
  state = { err: false };
  static getDerivedStateFromError() {
    return { err: true };
  }
  render() {
    if (this.state.err) {
      return (
        <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4 pt-16 text-center">
          <p className="font-display text-3xl text-slate-100">یک مشکل پیش‌آمده! 🛠️</p>
          <p className="max-w-md text-sm leading-7 text-slate-400">
            صفحهٔ درخواستی درست بارگذاری نشد. با دکمهٔ زیر دوباره تلاش کن؛ اگر تکرار شد، از بخش ارتباط با ما به ما خبر بده.
          </p>
          <button onClick={() => window.location.reload()} className="btn-saff">
            بارگذاری دوبارهٔ صفحه
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function Nav() {
  const { user, wallet, unread, refreshUnread, logout, ready } = useStore();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const { pathname } = useLocation();

  useEffect(() => {
    const h = () => setScrolled(window.scrollY > 24);
    h();
    window.addEventListener("scroll", h);
    return () => window.removeEventListener("scroll", h);
  }, []);
  useEffect(() => setOpen(false), [pathname]);
  /* زنگ اعلان‌ها: با هر جابه‌جایی و هر دقیقه تازه می‌شود (فقط حساب دانش‌آموزی) */
  useEffect(() => {
    if (!user || user.role !== "user") return;
    void refreshUnread();
    const t = setInterval(() => void refreshUnread(), 60_000);
    return () => clearInterval(t);
  }, [user?.id, pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <header
      className={`fixed inset-x-0 top-0 z-50 border-b transition-all duration-300 ${
        scrolled ? "border-slate-800 bg-ink/90 shadow-lg shadow-black/30 backdrop-blur-md" : "border-transparent bg-transparent"
      }`}
    >
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link to="/" className="group flex items-center gap-2.5">
          <IcLogo className="h-10 w-10 transition-transform duration-300 group-hover:rotate-6" />
          <span className="flex flex-col leading-none">
            <span className="font-display text-2xl text-slate-50">رَدِ راه</span>
            <span className="text-[10px] font-medium tracking-wide text-turq">مسیرت رو پیدا کن</span>
          </span>
        </Link>

        <nav className="hidden items-center gap-1 lg:flex">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === "/"}
              className={({ isActive }) =>
                `rounded-lg px-3.5 py-2 text-sm font-semibold transition ${
                  isActive ? "bg-turq/12 text-turq" : "text-slate-300 hover:bg-slate-800/70 hover:text-slate-100"
                }`
              }
            >
              {n.label}
            </NavLink>
          ))}
        </nav>

        <div className="hidden items-center gap-2 lg:flex">
          {user ? (
            <>
              {/* زنگ اعلان‌ها + موجودی واقعی کیف پول (فقط حساب دانش‌آموزی) */}
              {user.role === "user" && (
                <Link
                  to="/notifications"
                  className="relative flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 bg-ink2/80 transition hover:border-turq/60"
                  aria-label={unread ? `${fa(unread)} اعلان خوانده‌نشده` : "اعلان‌ها"}
                  title="اعلان‌ها"
                >
                  <IcBell className="h-5 w-5 text-slate-200" />
                  {unread > 0 && (
                    <span className="absolute -left-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-coral px-1 text-[10px] font-black text-white">
                      {fa(unread > 99 ? "۹۹+" : unread)}
                    </span>
                  )}
                </Link>
              )}
              {user.role === "user" && (
                <Link
                  to="/dashboard"
                  className="flex items-center gap-2 rounded-lg border border-slate-700 bg-ink2/80 px-3 py-1.5 text-sm transition hover:border-saff/60"
                  aria-label={`موجودی کیف پول ${wallet ? money(wallet.balanceToman) : "در حال بارگذاری"}`}
                >
                  <IcWallet className="h-4 w-4 text-saff" />
                  <span className="font-bold text-slate-100">{wallet ? money(wallet.balanceToman) : "…"}</span>
                </Link>
              )}
              <Link
                to={user.role === "admin" ? "/admin" : "/dashboard"}
                className="flex items-center gap-2 rounded-lg bg-slate-800/80 py-1.5 pl-3 pr-1.5 text-sm font-bold text-slate-100 transition hover:bg-slate-700"
              >
                <Avatar name={user.name} className="h-7 w-7 text-[11px]" />
                {user.role === "admin" ? "پنل مدیریت" : "داشبورد"}
              </Link>
              <button
                onClick={() => { logout(); nav("/"); }}
                className="cursor-pointer rounded-lg p-2 text-slate-400 transition hover:bg-slate-800 hover:text-coral"
                title="خروج"
              >
                <IcOut className="h-5 w-5" />
              </button>
            </>
          ) : ready ? (
            <>
              <Link to="/login" className="rounded-lg px-4 py-2 text-sm font-bold text-slate-200 transition hover:text-turq">
                ورود
              </Link>
              <Link to="/signup" className="btn-saff !py-2 text-sm">
                شروع رایگان
              </Link>
            </>
          ) : null}
        </div>

        <button
          className="cursor-pointer rounded-lg p-2 text-slate-200 transition hover:bg-slate-800 lg:hidden"
          onClick={() => setOpen((o) => !o)}
          aria-label="منو"
        >
          {open ? <IcX className="h-6 w-6" /> : <IcMenu className="h-6 w-6" />}
        </button>
      </div>

      {/* منوی موبایل */}
      <div className={`overflow-hidden border-t border-slate-800 bg-ink/97 backdrop-blur-md transition-all duration-300 lg:hidden ${open ? "max-h-96" : "max-h-0 border-t-0"}`}>
        <nav className="flex flex-col gap-1 p-4">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === "/"}
              className={({ isActive }) =>
                `rounded-lg px-4 py-2.5 text-sm font-bold ${isActive ? "bg-turq/12 text-turq" : "text-slate-200 hover:bg-slate-800"}`
              }
            >
              {n.label}
            </NavLink>
          ))}
          {user?.role === "user" && (
            <NavLink
              to="/notifications"
              className={({ isActive }) =>
                `mt-1 flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-bold ${isActive ? "bg-turq/12 text-turq" : "text-slate-200 hover:bg-slate-800"}`
              }
            >
              <IcBell className="h-4 w-4" />
              اعلان‌ها
              {unread > 0 && <span className="rounded-full bg-coral px-2 py-0.5 text-[10px] font-black text-white">{fa(unread)}</span>}
            </NavLink>
          )}
          <div className="mt-2 flex gap-2 border-t border-slate-800 pt-3">
            {user ? (
              <>
                <Link to={user.role === "admin" ? "/admin" : "/dashboard"} className="btn-turq flex-1 justify-center !py-2 text-sm">
                  {user.role === "admin" ? "پنل مدیریت" : "داشبورد من"}
                </Link>
                <button onClick={() => { logout(); nav("/"); }} className="btn-ghost !py-2 text-sm">خروج</button>
              </>
            ) : ready ? (
              <>
                <Link to="/login" className="btn-ghost flex-1 justify-center !py-2 text-sm">ورود</Link>
                <Link to="/signup" className="btn-saff flex-1 justify-center !py-2 text-sm">ثبت‌نام</Link>
              </>
            ) : null}
          </div>
        </nav>
      </div>
    </header>
  );
}

/** The eNAMAD trust-seal link, only when the operator configured one in the public site settings. */
function EnamadSeal() {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    api<{ "site.enamadUrl"?: unknown }>("settings")
      .then((values) => {
        const v = values?.["site.enamadUrl"];
        setUrl(typeof v === "string" && v.trim() ? v.trim() : null);
      })
      .catch(() => setUrl(null));
  }, []);
  if (!url) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="mt-5 inline-flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-300 transition hover:border-turq hover:text-turq"
      title="نشان اعتماد الکترونیکی (اینماد)"
    >
      نشان اینماد
    </a>
  );
}

function Footer() {
  /* ایمیل تماس از تنظیمات عمومی سایت (site.contactEmail) — همان نشانی‌ای که در «ارتباط با ما» نشان داده می‌شود */
  const site = useSiteSettings();
  const email = site.contactEmail || CONTACT_INFO.email;
  const emailHref = mailto(email);
  return (
    <footer className="relative border-t border-slate-800 bg-ink2/60">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-2 lg:grid-cols-4">
        <div>
          <div className="flex items-center gap-2.5">
            <IcLogo className="h-11 w-11" />
            <span className="font-display text-3xl text-slate-50">رَدِ راه</span>
          </div>
          <p className="mt-4 max-w-xs text-sm leading-7 text-slate-400">
            پلتفرم آموزش تخصصی مهندسی برای دانش‌آموزان ریاضی و فیزیک؛ از دوره‌های تخصصی خودرو با مدرک معتبر تا فایل‌ها و مطالب آموزشی.
          </p>
          {/* نشان اینماد فقط وقتی از تنظیمات سایت به آن پیوند داده شده باشد نشان داده می‌شود
              (بدون ثبت واقعی نشان، جعل آن بدتر از نبودش است) */}
          <EnamadSeal />
        </div>
        <div>
          <h4 className="font-display text-lg text-slate-100">دسترسی سریع</h4>
          <ul className="mt-4 space-y-2.5 text-sm text-slate-400">
            {[NAV.slice(1), [{ to: "/dashboard", label: "داشبورد" }]].flat().map((n) => (
              <li key={n.to}>
                <Link to={n.to} className="transition hover:text-turq">{n.label}</Link>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h4 className="font-display text-lg text-slate-100">بخش‌های آموزشی</h4>
          <ul className="mt-4 space-y-2.5 text-sm text-slate-400">
            <li><Link to="/courses/comp" className="transition hover:text-turq">دوره‌های مهندسی کامپیوتر</Link></li>
            <li><Link to="/courses/elec" className="transition hover:text-turq">دوره‌های مهندسی برق</Link></li>
            <li><Link to="/courses/mech" className="transition hover:text-turq">دوره‌های مهندسی مکانیک</Link></li>
            <li><Link to="/auto" className="transition hover:text-turq">دوره‌های تخصصی خودرو</Link></li>
            <li><Link to="/learn/files" className="transition hover:text-turq">فایل‌های آموزشی</Link></li>
            <li><Link to="/learn/articles" className="transition hover:text-turq">مقالات آموزشی</Link></li>
          </ul>
        </div>
        <div>
          <h4 className="font-display text-lg text-slate-100">قوانین</h4>
          <ul className="mt-4 space-y-2.5 text-sm text-slate-400">
            <li><Link to="/privacy" className="transition hover:text-turq">حریم خصوصی</Link></li>
            <li><Link to="/terms" className="transition hover:text-turq">قوانین و مقررات</Link></li>
          </ul>
          <h4 className="mt-6 font-display text-lg text-slate-100">با ما در تماس باش</h4>
          <ul className="mt-4 space-y-3 text-sm text-slate-400">
            <li>تهران، خیابان انقلاب، مجتمع آموزشی رَدِ راه، طبقهٔ ۴</li>
            <li dir="ltr" className="text-right">۰۲۱-۹۱۰۸۸۴۵۰</li>
            {emailHref ? (
              <li><a href={emailHref} className="transition hover:text-turq">{email}</a></li>
            ) : (
              <li>{email}</li>
            )}
            <li>شنبه تا پنجشنبه، ۹ صبح تا ۹ شب</li>
          </ul>
        </div>
      </div>
      <div className="border-t border-slate-800/70 py-5 text-center text-xs text-slate-500">
        © ۱۴۰۵ رَدِ راه — تمامی حقوق محفوظ است. ساخته‌شده با ♥ برای مهندسان آینده
      </div>
    </footer>
  );
}

/** Auth boot problems (network/server) — recorded by the auth layer, finally rendered somewhere. */
function AvailabilityBanner() {
  const { loadError } = useAuth();
  if (!loadError) return null;
  return (
    <div className="fixed inset-x-0 top-16 z-[60] bg-coral/90 px-4 py-2 text-center text-xs font-bold text-white">
      {loadError} —{" "}
      <button onClick={() => window.location.reload()} className="underline">
        تلاش دوباره
      </button>
    </div>
  );
}

function ToastHost() {
  const { toasts } = useStore();
  return (
    <div className="pointer-events-none fixed bottom-5 left-5 z-[90] flex w-[min(92vw,360px)] flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm font-semibold shadow-2xl backdrop-blur-md ${
            t.kind === "ok" ? "border-turq/40 bg-pine/95 text-teal-100" :
            t.kind === "err" ? "border-coral/50 bg-[#3a1512]/95 text-orange-100" :
            "border-slate-600 bg-ink2/95 text-slate-200"
          }`}
          style={{ animation: "tickPop .4s cubic-bezier(.22,1,.36,1)" }}
        >
          <span className={`mt-0.5 ${t.kind === "err" ? "text-coral" : "text-turq"}`}>
            <IcCheck className="h-4 w-4" />
          </span>
          {t.msg}
        </div>
      ))}
    </div>
  );
}

/* پوستهٔ مشترک: با هر تغییر مسیر، محتوا کامل از نو سوار می‌شود (رفع ماندن صفحهٔ قبل) */
function Shell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <div className="noise min-h-screen bg-ink">
      <ScrollToTop />
      <div key={pathname} className="page-in">
        <ErrorBoundary key={pathname}>{children}</ErrorBoundary>
      </div>
    </div>
  );
}

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <Shell>
      <Nav />
      <AvailabilityBanner />
      <main>{children}</main>
      <Footer />
      <ToastHost />
    </Shell>
  );
}
