import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { coursePath, type SpecialCourse } from "../lib/courses";
import { fa, jDate, money, num } from "../lib/data";
import { useStore, type WalletTx } from "../lib/store";
import { toWalletTx } from "../lib/billing";
import ClassroomButton from "../components/ClassroomButton";
import {
  IcArrow, IcBolt, IcCap, IcCard, IcChart, IcCheck, IcCog, IcDownload,
  IcMsg, IcOut, IcPlus, IcShield, IcTarget, IcWallet, Modal, Stars,
} from "../lib/ui";

type Tab = "overview" | "courses" | "wallet" | "reviews" | "settings";

const TABS: { id: Tab; label: string; ic: React.ReactNode }[] = [
  { id: "overview", label: "نمای کلی", ic: <IcChart className="h-5 w-5" /> },
  { id: "courses", label: "دوره‌های من", ic: <IcCap className="h-5 w-5" /> },
  { id: "wallet", label: "کیف پول", ic: <IcWallet className="h-5 w-5" /> },
  { id: "reviews", label: "نظرات من", ic: <IcMsg className="h-5 w-5" /> },
  { id: "settings", label: "تنظیمات", ic: <IcTarget className="h-5 w-5" /> },
];

const PRESETS = [200_000, 500_000, 1_000_000, 2_000_000];

/* آیکون نمایشی هر دوره */
const CourseIcon = ({ c }: { c: SpecialCourse }) =>
  c.art === "propulsion" ? <IcCog className="h-6 w-6" /> : <IcBolt className="h-6 w-6" />;

export default function Dashboard() {
  const { user, ready, logout, wallet, paymentConfig, topup, setProfile, toast, courses, getMajor, getCat, myEnrollments, myReviews, refreshReviews, refreshEnrollments, delReview } = useStore();
  const nav = useNavigate();
  const [tab, setTab] = useState<Tab>("overview");
  const [fundOpen, setFundOpen] = useState(false);
  const [amount, setAmount] = useState(500_000);
  const [custom, setCustom] = useState("");
  const [paying, setPaying] = useState(false);
  const [pName, setPName] = useState("");
  const [pEmail, setPEmail] = useState("");

  /* با هر باز شدن داشبورد، وضعیت ثبت‌نام‌ها و تأیید نظرات از سرور خوانده می‌شود */
  useEffect(() => {
    void refreshReviews();
    void refreshEnrollments();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps


  /* تا نشست اولیه بررسی شود، تصمیم نمی‌گیریم (وگرنه ریدایرکت ناخواسته رخ می‌دهد) */
  if (!ready) return null;
  if (!user) return <Navigate to="/login" replace />;
  const name = pName || user.name;
  const email = pEmail || user.email;

  const myCourses = courses.filter((c) => user.enrolled.includes(c.id));
  const progressOf = (courseId: string) => myEnrollments.find((e) => e.courseId === courseId)?.progressPct ?? 0;

  const onDeleteReview = async (id: string) => {
    const err = await delReview(id);
    if (err) toast(err, "err");
    else toast("نظرت حذف شد.", "info");
  };

  /* موجودی و دفتر تراکنش‌ها فقط از سرور */
  const balance = wallet?.balanceToman ?? 0;
  const history: WalletTx[] = (wallet?.recent ?? []).map(toWalletTx);
  const onlineOff = !!paymentConfig && !paymentConfig.provider;
  const minTopup = paymentConfig?.minTopupToman ?? 10_000;

  /* شارژ واقعی: سرور درگاه را شروع می‌کند و مرورگر به صفحهٔ درگاه می‌رود؛ موجودی فقط پس از تأیید درگاه زیاد می‌شود */
  const pay = async () => {
    const val = custom ? parseInt(custom.replace(/[^\d]/g, ""), 10) : amount;
    if (!val || val < minTopup) { toast(`حداقل مبلغ شارژ ${num(minTopup)} تومان است.`, "err"); return; }
    if (onlineOff) { toast("شارژ آنلاین فعلاً فعال نیست؛ با پشتیبانی تماس بگیر.", "err"); return; }
    setPaying(true);
    const err = await topup(val);
    if (err) { toast(err, "err"); setPaying(false); return; }
    // در حال انتقال به درگاه
  };

  const saveProfile = () => {
    if (name.trim().length < 3) { toast("نام کوتاه است.", "err"); return; }
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { toast("ایمیل معتبر نیست.", "err"); return; }
    void setProfile(name.trim(), email.trim());
  };

  const stat = (label: string, value: string, accent: string) => (
    <div className="rounded-xl border border-slate-800 bg-ink2/70 p-5">
      <p className="text-xs font-bold text-slate-500">{label}</p>
      <p className={`mt-1.5 font-display text-3xl ${accent}`}>{value}</p>
    </div>
  );

  return (
    <section className="mx-auto min-h-screen max-w-7xl px-4 pb-24 pt-24 sm:px-6">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="break-words font-display text-3xl text-slate-50 sm:text-4xl">داشبورد {user.name}</h1>
          <p className="mt-1 text-sm text-slate-500">عضویت از {jDate(user.joined)} · خوشحالیم که اینجایی 👋</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setFundOpen(true)} className="btn-saff"><IcPlus className="h-4 w-4" /> شارژ کیف پول</button>
          <button onClick={() => { logout(); nav("/"); }} className="btn-ghost"><IcOut className="h-4 w-4" /> خروج</button>
        </div>
      </div>

      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[240px_minmax(0,1fr)] lg:gap-8">
        {/* سایدبار */}
        <aside className="flex min-w-0 gap-2 overflow-x-auto pb-2 lg:flex-col lg:overflow-visible lg:pb-0">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex shrink-0 cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-sm font-bold transition ${
                tab === t.id ? "border-turq/60 bg-turq/10 text-turq" : "border-slate-800 bg-ink2/60 text-slate-400 hover:border-slate-600 hover:text-slate-200"
              }`}
            >
              {t.ic}
              {t.label}
            </button>
          ))}
        </aside>

        {/* محتوا */}
        <div className="min-w-0">
          {tab === "overview" && (
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {stat("موجودی کیف پول", money(balance), "text-saff")}
                {stat("دوره‌های من", fa(myCourses.length), "text-turq")}
                {stat("نظرات ثبت‌شده", fa(myReviews.length), "text-turq")}
                {stat("دوره‌های فعال سایت", fa(courses.length), "text-coral")}
              </div>

              {/* دوره‌های من */}
              <div className="rounded-xl border border-slate-800 bg-ink2/70 p-6">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-display text-xl text-slate-100">دوره‌های ثبت‌نام‌شدهٔ من</h2>
                  <button onClick={() => setTab("courses")} className="cursor-pointer text-xs font-black text-turq transition hover:text-teal-300">همهٔ دوره‌های من ←</button>
                </div>
                {myCourses.length === 0 ? (
                  <p className="rounded-lg bg-ink p-5 text-sm leading-7 text-slate-500">
                    هنوز در دوره‌ای ثبت‌نام نکرده‌ای.{" "}
                    <Link to="/courses" className="font-black text-saff">دوره‌های فعال را ببین ←</Link>
                  </p>
                ) : (
                  <div className="space-y-3 overflow-x-auto">
                    {myCourses.slice(0, 3).map((c) => {
                      const major = getMajor(c.majorId);
                      const cat = getCat(major, c.catId);
                      return (
                        <div key={c.id} className="flex min-w-[450px] items-center gap-4 rounded-lg bg-ink p-4">
                          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-turq/10 text-turq">
                            <CourseIcon c={c} />
                          </span>
                          <div className="min-w-0 flex-1">
                            <Link to={coursePath(c)} className="block truncate text-sm font-black text-slate-100 transition hover:text-turq">
                              {c.title}
                            </Link>
                            <p className="mt-0.5 text-[11px] text-slate-500">{major?.title} / {cat?.title} · {fa(c.hours)} ساعت</p>
                          </div>
                          {/* لینک کلاس از نقطهٔ دسترسیِ مخصوص ثبت‌نام‌شده می‌آید (ClassroomButton) */}
                          <ClassroomButton courseId={c.id} compact />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {/* دسترسی سریع */}
                <div className="rounded-xl border border-slate-800 bg-ink2/70 p-6">
                  <h2 className="font-display text-xl text-slate-100">دسترسی سریع</h2>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <Link to="/courses" className="group flex items-center gap-3 rounded-lg bg-ink p-4 transition hover:border-turq/40 border border-slate-800">
                      <IcCap className="h-5 w-5 text-turq" />
                      <span className="text-sm font-bold text-slate-200 transition group-hover:text-turq">دوره‌های تخصصی</span>
                    </Link>
                    <Link to="/learn/files" className="group flex items-center gap-3 rounded-lg bg-ink p-4 transition hover:border-turq/40 border border-slate-800">
                      <IcDownload className="h-5 w-5 text-turq" />
                      <span className="text-sm font-bold text-slate-200 transition group-hover:text-turq">فایل‌های آموزشی</span>
                    </Link>
                    <Link to="/learn/articles" className="group flex items-center gap-3 rounded-lg bg-ink p-4 transition hover:border-turq/40 border border-slate-800">
                      <IcMsg className="h-5 w-5 text-turq" />
                      <span className="text-sm font-bold text-slate-200 transition group-hover:text-turq">مقالات آموزشی</span>
                    </Link>
                    <Link to="/auto" className="group flex items-center gap-3 rounded-lg bg-ink p-4 transition hover:border-turq/40 border border-slate-800">
                      <IcShield className="h-5 w-5 text-turq" />
                      <span className="text-sm font-bold text-slate-200 transition group-hover:text-turq">دوره‌های خودرو</span>
                    </Link>
                  </div>
                </div>

                {/* آخرین تراکنش‌ها */}
                <div className="rounded-xl border border-slate-800 bg-ink2/70 p-6">
                  <div className="mb-4 flex items-center justify-between">
                    <h2 className="font-display text-xl text-slate-100">آخرین تراکنش‌ها</h2>
                    <button onClick={() => setTab("wallet")} className="cursor-pointer text-xs font-black text-turq transition hover:text-teal-300">کیف پول ←</button>
                  </div>
                  <div className="space-y-2.5 overflow-x-auto">
                    {history.slice(0, 3).map((h) => <TxRow key={h.id} h={h} />)}
                    {history.length === 0 && <p className="text-sm text-slate-500">تراکنشی نداری.</p>}
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === "courses" && (
            <div className="space-y-4 overflow-x-auto">
              {myCourses.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-700 p-6 text-center sm:p-14">
                  <p className="font-display text-2xl text-slate-300">هنوز در دوره‌ای ثبت‌نام نکرده‌ای</p>
                  <p className="mt-2 text-sm text-slate-500">
                    دوره‌های فعال سایت هم‌اکنون ثبت‌نام باز دارند؛ مدارک و مشخصات هر دوره در صفحهٔ خودش آمده است.
                  </p>
                  <Link to="/courses" className="btn-saff mt-5">دیدن دوره‌های فعال</Link>
                </div>
              ) : (
                myCourses.map((c) => {
                  const major = getMajor(c.majorId);
                  const cat = getCat(major, c.catId);
                  const prog = progressOf(c.id);
                  return (
                    <div key={c.id} className="flex min-w-[650px] items-center gap-4 rounded-xl border border-slate-800 bg-ink2/70 p-5">
                      <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-turq/10 text-turq">
                        <CourseIcon c={c} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <h3 className="font-display text-xl text-slate-100">{c.title}</h3>
                        <p className="mt-1 text-xs text-slate-500">
                          {major?.title} / {cat?.title} · {fa(c.hours)} ساعت · مدرس: {c.instructor}
                        </p>
                        <div className="mt-2.5 flex flex-wrap gap-2">
                          <span className="rounded-full bg-turq/12 px-2.5 py-1 text-[10px] font-black text-turq">{c.certificate}</span>
                          <span className="rounded-full bg-saff/12 px-2.5 py-1 text-[10px] font-black text-saff">{c.provider}</span>
                          <span className="rounded-full bg-ink px-2.5 py-1 text-[10px] font-bold text-slate-400">پلتفرم: {c.platform}</span>
                        </div>
                        {prog > 0 && (
                          <div className="mt-3 max-w-sm">
                            <div className="flex justify-between text-[10px] font-bold text-slate-500">
                              <span>پیشرفت دوره</span><span>{fa(prog)}٪</span>
                            </div>
                            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-ink">
                              <div className="h-full rounded-full bg-turq" style={{ width: `${prog}%` }} />
                            </div>
                          </div>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-2 sm:shrink-0">
                        <ClassroomButton courseId={c.id} showPending />
                        <Link to={`${coursePath(c)}/watch`} className="btn-turq justify-center text-sm">درس‌ها</Link>
                        <Link to={coursePath(c)} className="btn-ghost text-sm">صفحهٔ دوره</Link>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {tab === "wallet" && (
            <div className="space-y-6">
              <div className="relative overflow-hidden rounded-2xl border border-saff/30 bg-gradient-to-l from-pine/80 to-ink2 p-7">
                <div className="pointer-events-none absolute -left-10 -top-10 h-40 w-40 rounded-full bg-saff/10 blur-2xl" />
                <p className="text-sm font-bold text-slate-400">موجودی فعلی کیف پول</p>
                <p className="mt-2 break-words font-display text-4xl text-saff sm:text-5xl">{money(balance)}</p>
                <button onClick={() => setFundOpen(true)} disabled={onlineOff} className="btn-saff mt-5 disabled:cursor-not-allowed disabled:opacity-60">
                  <IcCard className="h-5 w-5" /> {onlineOff ? "شارژ آنلاین فعلاً فعال نیست" : "شارژ از درگاه بانکی"}
                </button>
                {paymentConfig?.sandbox && paymentConfig.provider && (
                  <p className="mt-3 text-xs font-bold text-saff">این سایت با درگاه آزمایشی کار می‌کند؛ پرداخت واقعی انجام نمی‌شود.</p>
                )}
                <div className="mt-4">
                  <button onClick={() => nav("/me/invoices")} className="cursor-pointer text-xs font-black text-turq transition hover:text-teal-300">صورتحساب‌ها ←</button>
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-ink2/70 p-6">
                <h3 className="font-display text-xl text-slate-100">تاریخچهٔ تراکنش‌ها</h3>
                <div className="mt-4 divide-y divide-slate-800 overflow-x-auto">
                  {history.map((h) => <TxRow key={h.id} h={h} big />)}
                  {history.length === 0 && <p className="py-4 text-sm text-slate-500">تراکنشی ثبت نشده.</p>}
                </div>
              </div>
            </div>
          )}

          {tab === "reviews" && (
            <div className="space-y-4">
              {myReviews.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-700 p-6 text-center text-slate-500 sm:p-14">
                  هنوز نظری ثبت نکرده‌ای؛ بعد از شرکت در دوره‌ها، نظرت به بقیه کمک می‌کند.
                </div>
              ) : (
                myReviews.map((r) => {
                  const target = r.courseTitle ?? courses.find((c) => c.id === r.courseId)?.title ?? "دورهٔ حذف‌شده";
                  const badge = r.status === "APPROVED"
                    ? "bg-turq/12 text-turq"
                    : r.status === "REJECTED" ? "bg-coral/12 text-coral" : "bg-saff/12 text-saff";
                  return (
                    <div key={r.id} className="rounded-xl border border-slate-800 bg-ink2/70 p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-black text-slate-100">{target}</p>
                        <div className="flex items-center gap-3">
                          <Stars value={r.rating} size="w-3.5 h-3.5" />
                          <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-black ${badge}`}>
                            {r.status === "APPROVED" ? "منتشرشده" : r.status === "REJECTED" ? "ردشده" : "در انتظار تأیید"}
                          </span>
                        </div>
                      </div>
                      <p className="mt-2 break-words text-sm leading-7 text-slate-400">{r.comment}</p>
                      {r.status === "REJECTED" && r.rejectReason && (
                        <p className="mt-2 rounded-lg bg-coral/10 px-3 py-2 text-xs leading-6 text-coral">دلیل رد: {r.rejectReason}</p>
                      )}
                      <div className="mt-2 flex items-center justify-between gap-2">
                        <p className="text-[11px] text-slate-600">{jDate(new Date(r.createdAt).getTime())}</p>
                        <button onClick={() => void onDeleteReview(r.courseId)} className="cursor-pointer text-[11px] font-black text-slate-500 transition hover:text-coral">حذف نظر</button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {tab === "settings" && (
            <div className="max-w-lg space-y-4">
              <div className="rounded-xl border border-slate-800 bg-ink2/70 p-6">
                <h2 className="font-display text-xl text-slate-100">اطلاعات حساب</h2>
                <div className="mt-4 space-y-4">
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-bold text-slate-400">نام و نام خانوادگی</span>
                    <input value={name} onChange={(e) => setPName(e.target.value)} className="inp" />
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-bold text-slate-400">ایمیل</span>
                    <input value={email} onChange={(e) => setPEmail(e.target.value)} className="inp" dir="ltr" />
                  </label>
                  <button onClick={saveProfile} className="btn-turq"><IcCheck className="h-4 w-4" /> ذخیرهٔ تغییرات</button>
                </div>
              </div>
              <div className="rounded-xl border border-coral/30 bg-coral/5 p-6">
                <h2 className="font-display text-xl text-coral">خروج از حساب</h2>
                <p className="mt-2 text-sm text-slate-400">دوره‌ها و کیف پولت حفظ می‌شود؛ هر وقت خواستی برگرد.</p>
                <button onClick={() => { logout(); nav("/"); }} className="btn-ghost mt-4 border-coral/40 text-coral hover:border-coral" >
                  <IcOut className="h-4 w-4" /> خروج
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* مودال شارژ کیف پول */}
      <Modal open={fundOpen} onClose={() => !paying && setFundOpen(false)} title="شارژ کیف پول">
        <div className="grid grid-cols-2 gap-2.5">
          {PRESETS.map((p) => (
            <button
              key={p}
              onClick={() => { setAmount(p); setCustom(""); }}
              className={`cursor-pointer rounded-lg border px-3 py-3 text-sm font-black transition ${
                !custom && amount === p ? "border-saff bg-saff/12 text-saff" : "border-slate-700 text-slate-300 hover:border-slate-500"
              }`}
            >
              {num(p)} تومان
            </button>
          ))}
        </div>
        <label className="mt-4 block">
          <span className="mb-1.5 block text-xs font-bold text-slate-400">یا مبلغ دلخواه (تومان)</span>
          <input value={custom} onChange={(e) => setCustom(e.target.value)} className="inp" dir="ltr" placeholder="مثلاً 750000" inputMode="numeric" />
        </label>
        <button onClick={() => void pay()} disabled={paying || onlineOff} className="btn-saff mt-5 w-full justify-center py-3 disabled:cursor-wait disabled:opacity-70">
          {paying ? "در حال اتصال به درگاه…" : <><IcCard className="h-5 w-5" /> پرداخت امن</>}
        </button>
        <p className="mt-3 text-center text-[11px] text-slate-600">
          {onlineOff
            ? "شارژ آنلاین فعلاً فعال نیست؛ برای افزایش موجودی با پشتیبانی تماس بگیر."
            : paymentConfig?.sandbox
              ? "پرداخت آزمایشی (درگاه Sandbox) — هیچ پول واقعی جابه‌جا نمی‌شود."
              : "پرداخت روی صفحهٔ درگاه بانکی انجام می‌شود؛ موجودی فقط پس از تأیید بانک زیاد می‌شود."}
        </p>
      </Modal>
    </section>
  );
}

function TxRow({ h, big = false }: { h: WalletTx; big?: boolean }) {
  const plus = h.amount > 0;
  return (
    <div className={`flex min-w-[400px] items-center justify-between gap-3 ${big ? "py-3.5" : "py-2"}`}>
      <div className="min-w-0">
        <p className={`break-words font-bold text-slate-200 ${big ? "text-sm" : "text-xs"}`}>{h.title}</p>
        <p className="text-[11px] text-slate-600">{jDate(h.date)}</p>
      </div>
      <span className={`shrink-0 font-display text-lg ${plus ? "text-turq" : "text-coral"}`}>
        {plus ? "+" : "−"}{money(Math.abs(h.amount))}
      </span>
    </div>
  );
}
