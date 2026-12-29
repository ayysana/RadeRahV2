import { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { MAJORS, getMajor, type SpecialCourse } from "../lib/courses";
import { FILE_CATS, FILE_FORMATS, type EduFile } from "../lib/learn";
import { ARTICLE_CATS, type Article } from "../lib/articles";
import { fa, jDate, money, uid } from "../lib/data";
import { useStore, type Review } from "../lib/store";
import {
  Avatar, IcBook, IcCap, IcChart, IcCheck, IcDownload, IcEdit, IcFile,
  IcMsg, IcNews, IcOut, IcPlus, IcTrash, IcUsers, IcWallet, IcX, Modal, Stars,
} from "../lib/ui";

type Tab = "overview" | "users" | "courses" | "files" | "articles" | "reviews" | "messages";

const TABS: { id: Tab; label: string; ic: React.ReactNode }[] = [
  { id: "overview", label: "آمار کلی", ic: <IcChart className="h-5 w-5" /> },
  { id: "users", label: "کاربران", ic: <IcUsers className="h-5 w-5" /> },
  { id: "courses", label: "دوره‌ها", ic: <IcCap className="h-5 w-5" /> },
  { id: "files", label: "فایل‌ها", ic: <IcFile className="h-5 w-5" /> },
  { id: "articles", label: "مقالات", ic: <IcNews className="h-5 w-5" /> },
  { id: "reviews", label: "نظرات", ic: <IcMsg className="h-5 w-5" /> },
  { id: "messages", label: "پیام‌ها", ic: <IcMsg className="h-5 w-5" /> },
];

/* فیلدهای متنیِ چندخطی دوره (هر خط یک مورد) */
type ListField = "outcomes" | "audience";

export default function Admin() {
  const {
    state, user, ready, logout, setBalance, toggleBlock, saveCourse, delCourse,
    saveFile, delFile, saveArticle, delArticle, approveReview, delReview, toast,
  } = useStore();
  const nav = useNavigate();
  const [tab, setTab] = useState<Tab>("overview");

  /* فرم دوره */
  const [courseForm, setCourseForm] = useState<SpecialCourse | null>(null);
  const [courseIsNew, setCourseIsNew] = useState(false);
  /* فرم فایل */
  const [fileForm, setFileForm] = useState<EduFile | null>(null);
  const [fileIsNew, setFileIsNew] = useState(false);
  /* فرم مقاله */
  const [articleForm, setArticleForm] = useState<Article | null>(null);
  const [articleIsNew, setArticleIsNew] = useState(false);
  /* تنظیم موجودی کاربر */
  const [balUser, setBalUser] = useState<string | null>(null);
  const [balAmount, setBalAmount] = useState("");

  if (!ready) return null;
  if (!user) return <Navigate to="/staff/login" replace />;
  if (user.role !== "admin") return <Navigate to="/dashboard" replace />;

  const enrollments = state.users.reduce((s, u) => s + u.enrolled.length, 0);
  const pendingReviews = state.reviews.filter((r) => !r.approved);

  /* ---------- دوره ---------- */
  const openCourse = (c?: SpecialCourse) => {
    if (c) { setCourseForm({ ...c }); setCourseIsNew(false); }
    else {
      setCourseIsNew(true);
      setCourseForm({
        id: uid(), title: "", majorId: MAJORS[0].id, catId: MAJORS[0].cats[0].id,
        hours: 40, instructor: "", instructorBio: "", provider: "شرکت ایپکو ایران‌خودرو",
        certificate: "دارای مدرک معتبر از ایران‌خودرو", platform: "Roomit (رومیت)",
        link: "", intro: "", outcomes: [], audience: [],
      });
    }
  };

  const changeCourseMajor = (majorId: string) => {
    setCourseForm((f) => f ? { ...f, majorId, catId: getMajor(majorId)!.cats[0].id } : f);
  };

  const setListField = (field: ListField, v: string) =>
    setCourseForm((f) => f ? { ...f, [field]: v.split("\n").map((x) => x.trim()).filter(Boolean) } : f);

  /* ---------- فایل ---------- */
  const openFile = (f?: EduFile) => {
    if (f) { setFileForm({ ...f }); setFileIsNew(false); }
    else {
      setFileIsNew(true);
      setFileForm({ id: uid(), title: "", desc: "", category: FILE_CATS[0], format: FILE_FORMATS[0], size: "", url: "", createdAt: Date.now() });
    }
  };

  /* ---------- مقاله ---------- */
  const openArticle = (a?: Article) => {
    if (a) { setArticleForm({ ...a }); setArticleIsNew(false); }
    else {
      setArticleIsNew(true);
      setArticleForm({ id: uid(), title: "", intro: "", body: "", author: "", authorRole: "", category: ARTICLE_CATS[0], date: Date.now(), tags: [] });
    }
  };

  const applyBalance = () => {
    const v = parseInt(balAmount.replace(/[^\d-]/g, ""), 10);
    if (!balUser || !v || v === 0) { toast("مبلغ معتبر وارد کن (مثبت یا منفی).", "err"); return; }
    setBalance(balUser, v);
    setBalUser(null); setBalAmount("");
  };

  const targetName = (r: Review): string =>
    state.courses.find((c) => c.id === r.targetId)?.title ?? "دورهٔ حذف‌شده";

  const stat = (label: string, value: string, accent: string) => (
    <div className="rounded-xl border border-slate-800 bg-ink2/70 p-5">
      <p className="text-xs font-bold text-slate-500">{label}</p>
      <p className={`mt-1.5 font-display text-2xl ${accent}`}>{value}</p>
    </div>
  );

  return (
    <section className="mx-auto min-h-screen max-w-7xl px-4 pb-24 pt-24 sm:px-6">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-3 font-display text-3xl text-slate-50 sm:text-4xl">
            پنل مدیریت
            <span className="rounded-full bg-coral/12 px-3 py-1 text-xs font-black text-coral">دسترسی کامل</span>
          </h1>
          <p className="mt-1 text-sm text-slate-500">مدیریت دوره‌ها، فایل‌ها، مقالات، کاربران و پیام‌های رَدِ راه</p>
        </div>
        <button onClick={() => { logout(); nav("/"); }} className="btn-ghost"><IcOut className="h-4 w-4" /> خروج</button>
      </div>

      <div className="grid gap-8 lg:grid-cols-[230px_1fr]">
        <aside className="flex gap-2 overflow-x-auto lg:flex-col lg:overflow-visible">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex shrink-0 cursor-pointer items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-bold transition ${
                tab === t.id ? "border-coral/50 bg-coral/10 text-coral" : "border-slate-800 bg-ink2/60 text-slate-400 hover:border-slate-600 hover:text-slate-200"
              }`}
            >
              <span className="flex items-center gap-3">{t.ic}{t.label}</span>
              {t.id === "reviews" && pendingReviews.length > 0 && (
                <span className="rounded-full bg-saff px-2 py-0.5 text-[10px] font-black text-ink">{fa(pendingReviews.length)}</span>
              )}
            </button>
          ))}
        </aside>

        <div>
          {/* ===== آمار کلی ===== */}
          {tab === "overview" && (
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {stat("کاربران ثبت‌شده", fa(state.users.filter((u) => u.role === "user").length), "text-turq")}
                {stat("ثبت‌نام دوره‌ها", fa(enrollments), "text-saff")}
                {stat("دوره‌های فعال", fa(state.courses.length), "text-coral")}
                {stat("نظرات در انتظار تأیید", fa(pendingReviews.length), "text-saff")}
              </div>

              <div className="rounded-xl border border-slate-800 bg-ink2/70 p-6">
                <h2 className="font-display text-xl text-slate-100">محتوای آموزشی</h2>
                <div className="mt-4 grid gap-4 sm:grid-cols-3">
                  <Link to="/admin" onClick={() => setTab("files")} className="group rounded-xl bg-ink p-5 transition hover:border-turq/40 border border-slate-800">
                    <p className="font-display text-3xl text-turq">{fa(state.files.length)}</p>
                    <p className="mt-1 text-sm font-bold text-slate-400 group-hover:text-turq">فایل آموزشی منتشرشده</p>
                  </Link>
                  <Link to="/admin" onClick={() => setTab("articles")} className="group rounded-xl bg-ink p-5 transition hover:border-turq/40 border border-slate-800">
                    <p className="font-display text-3xl text-saff">{fa(state.articles.length)}</p>
                    <p className="mt-1 text-sm font-bold text-slate-400 group-hover:text-turq">مقالهٔ منتشرشده</p>
                  </Link>
                  <Link to="/admin" onClick={() => setTab("courses")} className="group rounded-xl bg-ink p-5 transition hover:border-turq/40 border border-slate-800">
                    <p className="font-display text-3xl text-coral">{fa(MAJORS.length)}</p>
                    <p className="mt-1 text-sm font-bold text-slate-400 group-hover:text-turq">رشتهٔ مهندسی در ساختار دوره‌ها</p>
                  </Link>
                </div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-ink2/70 p-6">
                <h2 className="font-display text-xl text-slate-100">آخرین پیام‌ها</h2>
                <div className="mt-4 space-y-2.5">
                  {state.messages.slice(0, 4).map((m) => (
                    <div key={m.id} className="flex items-center justify-between gap-3 rounded-lg bg-ink p-3.5 text-sm">
                      <span className="font-bold text-slate-200">{m.subject}</span>
                      <span className="hidden text-xs text-slate-500 sm:block">{m.name} · {jDate(m.date)}</span>
                    </div>
                  ))}
                  {state.messages.length === 0 && <p className="text-sm text-slate-500">پیامی نیست.</p>}
                </div>
              </div>
            </div>
          )}

          {/* ===== کاربران ===== */}
          {tab === "users" && (
            <div className="overflow-x-auto rounded-xl border border-slate-800 bg-ink2/70">
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="border-b border-slate-800 text-right text-xs text-slate-500">
                    <th className="p-4 font-bold">کاربر</th>
                    <th className="p-4 font-bold">موجودی</th>
                    <th className="p-4 font-bold">دوره‌ها</th>
                    <th className="p-4 font-bold">عضویت</th>
                    <th className="p-4 font-bold">وضعیت</th>
                    <th className="p-4 font-bold">عملیات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {state.users.filter((u) => u.role !== "admin").map((u) => (
                    <tr key={u.id} className="transition hover:bg-ink">
                      <td className="p-4">
                        <div className="flex items-center gap-3">
                          <Avatar name={u.name} className="h-9 w-9 text-xs" />
                          <div>
                            <p className="font-black text-slate-100">{u.name}</p>
                            <p className="text-[11px] text-slate-500" dir="ltr">{u.email}</p>
                          </div>
                        </div>
                      </td>
                      <td className="p-4 font-bold text-saff">{money(u.balance)}</td>
                      <td className="p-4 text-slate-300">{fa(u.enrolled.length)} دوره</td>
                      <td className="p-4 text-xs text-slate-500">{jDate(u.joined)}</td>
                      <td className="p-4">
                        {u.blocked
                          ? <span className="rounded-full bg-coral/12 px-2.5 py-1 text-[10px] font-black text-coral">مسدود</span>
                          : <span className="rounded-full bg-turq/12 px-2.5 py-1 text-[10px] font-black text-turq">فعال</span>}
                      </td>
                      <td className="p-4">
                        <div className="flex gap-1.5">
                          <button onClick={() => { setBalUser(u.id); setBalAmount(""); }} className="cursor-pointer rounded-lg border border-slate-700 p-2 text-slate-400 transition hover:border-saff hover:text-saff" title="تنظیم موجودی">
                            <IcWallet className="h-4 w-4" />
                          </button>
                          <button onClick={() => toggleBlock(u.id)} className={`cursor-pointer rounded-lg border p-2 transition ${u.blocked ? "border-turq/50 text-turq" : "border-slate-700 text-slate-400 hover:border-coral hover:text-coral"}`} title={u.blocked ? "آزادسازی" : "مسدودسازی"}>
                            {u.blocked ? <IcCheck className="h-4 w-4" /> : <IcX className="h-4 w-4" />}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* ===== دوره‌ها ===== */}
          {tab === "courses" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display text-2xl text-slate-100">مدیریت دوره‌های فعال ({fa(state.courses.length)})</h2>
                <button onClick={() => openCourse()} className="btn-saff py-2 text-sm"><IcPlus className="h-4 w-4" /> دورهٔ جدید</button>
              </div>
              <p className="rounded-xl border border-slate-800 bg-ink2/50 p-4 text-xs leading-6 text-slate-500">
                فقط دوره‌های «فعال» را اضافه کنید؛ شاخه‌های در حال توسعه به‌صورت خودکار «به‌زودی» نمایش داده می‌شوند.
                لینک رومیت را در فیلد «لینک ثبت‌نام» قرار دهید تا دکمهٔ ورود به کلاس فعال شود.
              </p>
              <div className="space-y-3">
                {state.courses.map((c) => {
                  const major = getMajor(c.majorId);
                  return (
                    <div key={c.id} className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-800 bg-ink2/70 p-4">
                      <span className="rounded-full bg-turq/12 px-2.5 py-1 text-[11px] font-black text-turq">{major?.title}</span>
                      <div className="min-w-0 flex-1">
                        <p className="font-black text-slate-100">{c.title}</p>
                        <p className="text-[11px] text-slate-500">
                          {c.instructor} · {fa(c.hours)} ساعت · {c.provider}
                          {c.link ? " · لینک رومیت ثبت شده" : " · بدون لینک رومیت"}
                        </p>
                      </div>
                      <button onClick={() => openCourse(c)} className="cursor-pointer rounded-lg border border-slate-700 p-2 text-slate-400 transition hover:border-turq hover:text-turq" title="ویرایش">
                        <IcEdit className="h-4 w-4" />
                      </button>
                      <button onClick={() => delCourse(c.id)} className="cursor-pointer rounded-lg border border-slate-700 p-2 text-slate-400 transition hover:border-coral hover:text-coral" title="حذف">
                        <IcTrash className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
                {state.courses.length === 0 && (
                  <p className="rounded-xl border border-dashed border-slate-700 p-10 text-center text-slate-500">دورهٔ فعالی ثبت نشده.</p>
                )}
              </div>
            </div>
          )}

          {/* ===== فایل‌ها ===== */}
          {tab === "files" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display text-2xl text-slate-100">فایل‌های آموزشی ({fa(state.files.length)})</h2>
                <button onClick={() => openFile()} className="btn-saff py-2 text-sm"><IcPlus className="h-4 w-4" /> فایل جدید</button>
              </div>
              <p className="rounded-xl border border-slate-800 bg-ink2/50 p-4 text-xs leading-6 text-slate-500">
                برای انتشار فایل آموزشی، عنوان، دسته، قالب و «لینک دانلود» فایل واقعی را وارد کنید؛ فایل بلافاصله در بخش
                «فایل‌های آموزشی» برای کاربران نمایش داده می‌شود.
              </p>
              <div className="space-y-3">
                {state.files.map((f) => (
                  <div key={f.id} className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-800 bg-ink2/70 p-4">
                    <span className="rounded-full bg-pine/60 px-2.5 py-1 text-[11px] font-black text-turq">{f.category}</span>
                    <div className="min-w-0 flex-1">
                      <p className="font-black text-slate-100">{f.title}</p>
                      <p className="text-[11px] text-slate-500">{f.format} · {jDate(f.createdAt)} · <span dir="ltr">{f.url}</span></p>
                    </div>
                    <a href={f.url} target="_blank" rel="noreferrer" className="cursor-pointer rounded-lg border border-slate-700 p-2 text-slate-400 transition hover:border-turq hover:text-turq" title="بررسی لینک">
                      <IcDownload className="h-4 w-4" />
                    </a>
                    <button onClick={() => openFile(f)} className="cursor-pointer rounded-lg border border-slate-700 p-2 text-slate-400 transition hover:border-turq hover:text-turq" title="ویرایش">
                      <IcEdit className="h-4 w-4" />
                    </button>
                    <button onClick={() => delFile(f.id)} className="cursor-pointer rounded-lg border border-slate-700 p-2 text-slate-400 transition hover:border-coral hover:text-coral" title="حذف">
                      <IcTrash className="h-4 w-4" />
                    </button>
                  </div>
                ))}
                {state.files.length === 0 && (
                  <p className="rounded-xl border border-dashed border-slate-700 p-10 text-center text-slate-500">
                    هنوز فایلی منتشر نشده؛ اولین فایل آموزشی را اضافه کن.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* ===== مقالات ===== */}
          {tab === "articles" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display text-2xl text-slate-100">مقالات ({fa(state.articles.length)})</h2>
                <button onClick={() => openArticle()} className="btn-saff py-2 text-sm"><IcPlus className="h-4 w-4" /> مقالهٔ جدید</button>
              </div>
              <p className="rounded-xl border border-slate-800 bg-ink2/50 p-4 text-xs leading-6 text-slate-500">
                متن مقاله به قالب Markdown نوشته می‌شود؛ عنوان‌ها با «## »، فهرست با «- »، پررنگ با «**متن**»
                و پیوند با «[متن](نشانی)». زمان مطالعه و فهرست مطالب به‌صورت خودکار محاسبه می‌شوند.
              </p>
              <div className="space-y-3">
                {state.articles.map((a) => (
                  <div key={a.id} className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-800 bg-ink2/70 p-4">
                    <span className="rounded-full bg-saff/12 px-2.5 py-1 text-[11px] font-black text-saff">{a.category}</span>
                    <div className="min-w-0 flex-1">
                      <p className="font-black text-slate-100">{a.title}</p>
                      <p className="text-[11px] text-slate-500">
                        {a.author ? `${a.author} · ` : ""}
                        {a.date ? jDate(a.date) : "بدون تاریخ"}
                      </p>
                    </div>
                    <button onClick={() => openArticle(a)} className="cursor-pointer rounded-lg border border-slate-700 p-2 text-slate-400 transition hover:border-turq hover:text-turq" title="ویرایش">
                      <IcEdit className="h-4 w-4" />
                    </button>
                    <button onClick={() => delArticle(a.id)} className="cursor-pointer rounded-lg border border-slate-700 p-2 text-slate-400 transition hover:border-coral hover:text-coral" title="حذف">
                      <IcTrash className="h-4 w-4" />
                    </button>
                  </div>
                ))}
                {state.articles.length === 0 && (
                  <p className="rounded-xl border border-dashed border-slate-700 p-10 text-center text-slate-500">
                    هنوز مقاله‌ای منتشر نشده؛ اولین مقالهٔ آموزشی را اضافه کن.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* ===== نظرات ===== */}
          {tab === "reviews" && (
            <div className="space-y-3">
              <h2 className="font-display text-2xl text-slate-100">مدیریت نظرات ({fa(state.reviews.length)})</h2>
              {state.reviews.length === 0 && <p className="rounded-xl border border-dashed border-slate-700 p-10 text-center text-slate-500">نظری ثبت نشده.</p>}
              {state.reviews.map((r) => (
                <div key={r.id} className={`rounded-xl border p-5 ${r.approved ? "border-slate-800 bg-ink2/70" : "border-saff/40 bg-saff/5"}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <Avatar name={r.userName} className="h-9 w-9 text-xs" />
                      <div>
                        <p className="text-sm font-black text-slate-100">{r.userName} <span className="mr-1 text-[11px] font-normal text-slate-500">→ {targetName(r)}</span></p>
                        <p className="text-[11px] text-slate-600">{jDate(r.date)}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Stars value={r.rating} size="w-3.5 h-3.5" />
                      <button
                        onClick={() => approveReview(r.id, !r.approved)}
                        className={`cursor-pointer rounded-lg border px-3 py-1.5 text-[11px] font-black transition ${r.approved ? "border-slate-600 text-slate-400 hover:border-saff hover:text-saff" : "border-turq/50 bg-turq/10 text-turq"}`}
                      >
                        {r.approved ? "لغو تأیید" : "تأیید و انتشار"}
                      </button>
                      <button onClick={() => delReview(r.id)} className="cursor-pointer rounded-lg border border-slate-700 p-1.5 text-slate-400 transition hover:border-coral hover:text-coral" title="حذف">
                        <IcTrash className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                  <p className="mt-3 text-sm leading-7 text-slate-400">{r.comment}</p>
                </div>
              ))}
            </div>
          )}

          {/* ===== پیام‌ها ===== */}
          {tab === "messages" && (
            <div className="space-y-3">
              <h2 className="font-display text-2xl text-slate-100">صندوق پیام‌ها ({fa(state.messages.length)})</h2>
              {state.messages.map((m) => (
                <div key={m.id} className="rounded-xl border border-slate-800 bg-ink2/70 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-black text-slate-100">{m.subject}</p>
                    <p className="text-[11px] text-slate-600">{jDate(m.date)}</p>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">{m.name} — <span dir="ltr">{m.email}</span></p>
                  <p className="mt-2 text-sm leading-7 text-slate-400">{m.body}</p>
                </div>
              ))}
              {state.messages.length === 0 && <p className="rounded-xl border border-dashed border-slate-700 p-10 text-center text-slate-500">پیامی نیست.</p>}
            </div>
          )}
        </div>
      </div>

      {/* مودال ویرایش دوره */}
      <Modal open={!!courseForm} onClose={() => setCourseForm(null)} title={courseIsNew ? "دورهٔ جدید" : "ویرایش دوره"} wide>
        {courseForm && (
          <div className="space-y-4">
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">عنوان دوره</span>
              <input value={courseForm.title} onChange={(e) => setCourseForm({ ...courseForm, title: e.target.value })} className="inp" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-400">رشتهٔ مهندسی</span>
                <select value={courseForm.majorId} onChange={(e) => changeCourseMajor(e.target.value)} className="inp cursor-pointer">
                  {MAJORS.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-400">شاخهٔ تخصصی</span>
                <select value={courseForm.catId} onChange={(e) => setCourseForm({ ...courseForm, catId: e.target.value })} className="inp cursor-pointer">
                  {(getMajor(courseForm.majorId)?.cats ?? []).map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-400">مدرس</span>
                <input value={courseForm.instructor} onChange={(e) => setCourseForm({ ...courseForm, instructor: e.target.value })} className="inp" />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-400">سابقه / عنوان مدرس</span>
                <input value={courseForm.instructorBio} onChange={(e) => setCourseForm({ ...courseForm, instructorBio: e.target.value })} className="inp" />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-400">مدت (ساعت)</span>
                <input value={courseForm.hours} onChange={(e) => setCourseForm({ ...courseForm, hours: +e.target.value || 0 })} className="inp" dir="ltr" inputMode="numeric" />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-400">پلتفرم برگزاری</span>
                <input value={courseForm.platform} onChange={(e) => setCourseForm({ ...courseForm, platform: e.target.value })} className="inp" />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-400">ارائه‌دهنده</span>
                <input value={courseForm.provider} onChange={(e) => setCourseForm({ ...courseForm, provider: e.target.value })} className="inp" />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-400">مدرک</span>
                <input value={courseForm.certificate} onChange={(e) => setCourseForm({ ...courseForm, certificate: e.target.value })} className="inp" />
              </label>
            </div>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">لینک ثبت‌نام رومیت (خالی = در انتظار لینک)</span>
              <input value={courseForm.link} onChange={(e) => setCourseForm({ ...courseForm, link: e.target.value })} className="inp" dir="ltr" placeholder="https://roomit.ir/…" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">معرفی دوره</span>
              <textarea value={courseForm.intro} onChange={(e) => setCourseForm({ ...courseForm, intro: e.target.value })} rows={3} className="inp resize-none" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">محورهای آموزشی (هر خط یک مورد)</span>
              <textarea value={courseForm.outcomes.join("\n")} onChange={(e) => setListField("outcomes", e.target.value)} rows={4} className="inp resize-none" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">مخاطبان دوره (هر خط یک مورد)</span>
              <textarea value={courseForm.audience.join("\n")} onChange={(e) => setListField("audience", e.target.value)} rows={4} className="inp resize-none" />
            </label>
            <div className="flex gap-2 border-t border-slate-800 pt-4">
              <button
                onClick={() => {
                  if (courseForm.title.trim().length < 3) { toast("عنوان دوره را بنویس.", "err"); return; }
                  if (courseForm.instructor.trim().length < 2) { toast("نام مدرس را بنویس.", "err"); return; }
                  saveCourse(courseForm); setCourseForm(null);
                }}
                className="btn-saff flex-1 justify-center"
              >
                ذخیرهٔ دوره
              </button>
              <button onClick={() => setCourseForm(null)} className="btn-ghost">انصراف</button>
            </div>
          </div>
        )}
      </Modal>

      {/* مودال ویرایش فایل */}
      <Modal open={!!fileForm} onClose={() => setFileForm(null)} title={fileIsNew ? "فایل آموزشی جدید" : "ویرایش فایل"} wide>
        {fileForm && (
          <div className="space-y-4">
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">عنوان فایل</span>
              <input value={fileForm.title} onChange={(e) => setFileForm({ ...fileForm, title: e.target.value })} className="inp" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">توضیح کوتاه</span>
              <textarea value={fileForm.desc} onChange={(e) => setFileForm({ ...fileForm, desc: e.target.value })} rows={2} className="inp resize-none" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-400">دستهٔ آموزشی</span>
                <select value={fileForm.category} onChange={(e) => setFileForm({ ...fileForm, category: e.target.value as EduFile["category"] })} className="inp cursor-pointer">
                  {FILE_CATS.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-400">قالب</span>
                <select value={fileForm.format} onChange={(e) => setFileForm({ ...fileForm, format: e.target.value as EduFile["format"] })} className="inp cursor-pointer">
                  {FILE_FORMATS.map((f) => <option key={f} value={f}>{f}</option>)}
                </select>
              </label>
            </div>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">حجم فایل (در صورت موجود بودن)</span>
              <input value={fileForm.size ?? ""} onChange={(e) => setFileForm({ ...fileForm, size: e.target.value })} className="inp" placeholder="مثلاً ۲.۴ مگابایت" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">لینک دانلود فایل</span>
              <input value={fileForm.url} onChange={(e) => setFileForm({ ...fileForm, url: e.target.value })} className="inp" dir="ltr" placeholder="https://…" />
            </label>
            <div className="flex gap-2 border-t border-slate-800 pt-4">
              <button
                onClick={() => {
                  if (fileForm.title.trim().length < 3) { toast("عنوان فایل را بنویس.", "err"); return; }
                  if (!fileForm.url.trim()) { toast("لینک دانلود فایل لازم است.", "err"); return; }
                  saveFile(fileForm); setFileForm(null);
                }}
                className="btn-saff flex-1 justify-center"
              >
                ذخیرهٔ فایل
              </button>
              <button onClick={() => setFileForm(null)} className="btn-ghost">انصراف</button>
            </div>
          </div>
        )}
      </Modal>

      {/* مودال ویرایش مقاله */}
      <Modal open={!!articleForm} onClose={() => setArticleForm(null)} title={articleIsNew ? "مقالهٔ جدید" : "ویرایش مقاله"} wide>
        {articleForm && (
          <div className="space-y-4">
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">عنوان مقاله</span>
              <input value={articleForm.title} onChange={(e) => setArticleForm({ ...articleForm, title: e.target.value })} className="inp" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-400">دستهٔ موضوعی</span>
                <select value={articleForm.category} onChange={(e) => setArticleForm({ ...articleForm, category: e.target.value as Article["category"] })} className="inp cursor-pointer">
                  {ARTICLE_CATS.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-400">نویسنده (اختیاری — اگر نام نویسنده در دسترس است)</span>
                <input value={articleForm.author ?? ""} onChange={(e) => setArticleForm({ ...articleForm, author: e.target.value })} className="inp" />
              </label>
            </div>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">عنوان نویسنده (اختیاری)</span>
              <input value={articleForm.authorRole ?? ""} onChange={(e) => setArticleForm({ ...articleForm, authorRole: e.target.value })} className="inp" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-400">لینک تصویر جلد بزرگ (اختیاری)</span>
                <input value={articleForm.cover ?? ""} onChange={(e) => setArticleForm({ ...articleForm, cover: e.target.value })} className="inp" dir="ltr" placeholder="/articles/… یا https://…" />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-400">لینک تصویر جلد سبک موبایل (اختیاری)</span>
                <input value={articleForm.coverSmall ?? ""} onChange={(e) => setArticleForm({ ...articleForm, coverSmall: e.target.value })} className="inp" dir="ltr" placeholder="/articles/… یا https://…" />
              </label>
            </div>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">برچسب‌ها (اختیاری — با ویرگول جدا شوند)</span>
              <input
                value={(articleForm.tags ?? []).join("، ")}
                onChange={(e) => setArticleForm({ ...articleForm, tags: e.target.value.split(/[،,]/).map((t) => t.trim()).filter(Boolean) })}
                className="inp"
                placeholder="خودرو، باتری، عیب‌یابی"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">چکیده / لید مقاله</span>
              <textarea value={articleForm.intro} onChange={(e) => setArticleForm({ ...articleForm, intro: e.target.value })} rows={2} className="inp resize-none" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">متن اصلی (Markdown)</span>
              <textarea value={articleForm.body} onChange={(e) => setArticleForm({ ...articleForm, body: e.target.value })} rows={10} className="inp resize-none font-normal leading-7" dir="auto" />
              <span className="mt-1.5 block text-[11px] leading-6 text-slate-500">
                پاراگراف‌ها با یک خط خالی جدا می‌شوند؛ عنوان‌ها با «## » و «### »، فهرست با «- »،
                نقل‌قول با «&gt; »، پررنگ با «**متن**» و پیوند با «[متن](نشانی)». تصویر با زیرنویس نیز
                به‌صورت بلوک &lt;figure&gt; قابل درج است. زمان مطالعه خودکار محاسبه می‌شود.
              </span>
            </label>
            <div className="flex gap-2 border-t border-slate-800 pt-4">
              <button
                onClick={() => {
                  if (articleForm.title.trim().length < 3) { toast("عنوان مقاله را بنویس.", "err"); return; }
                  if (articleForm.intro.trim().length < 10) { toast("چکیدهٔ مقاله را کامل‌تر بنویس.", "err"); return; }
                  if (articleForm.body.trim().length < 20) { toast("متن مقاله را کامل‌تر بنویس.", "err"); return; }
                  saveArticle(articleForm); setArticleForm(null);
                }}
                className="btn-saff flex-1 justify-center"
              >
                ذخیرهٔ مقاله
              </button>
              <button onClick={() => setArticleForm(null)} className="btn-ghost">انصراف</button>
            </div>
          </div>
        )}
      </Modal>

      {/* مودال تنظیم موجودی */}
      <Modal open={!!balUser} onClose={() => setBalUser(null)} title="تنظیم موجودی کاربر">
        <p className="text-sm text-slate-400">
          مبلغ را به تومان وارد کن؛ برای کسر، عدد منفی بنویس.
          {balUser && <span className="mr-1 font-black text-slate-200">({state.users.find((u) => u.id === balUser)?.name})</span>}
        </p>
        <input value={balAmount} onChange={(e) => setBalAmount(e.target.value)} className="inp mt-3" dir="ltr" placeholder="مثلاً 500000 یا -200000" inputMode="numeric" />
        <button onClick={applyBalance} className="btn-saff mt-4 w-full justify-center">اعمال تغییر</button>
      </Modal>

      <div className="mt-10 text-center text-xs text-slate-600">
        <Link to="/" className="transition hover:text-turq">بازگشت به سایت ←</Link>
      </div>
    </section>
  );
}
