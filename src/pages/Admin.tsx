import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import type {
  AdminUserListItemDto,
  ArticleDto,
  CourseDto,
  CourseItemDto,
  CourseItemKind,
  EnrollmentDto,
  FileDto,
  ReviewDto,
  ReviewStatus,
  Role,
  Permission,
} from "@raderah/shared";
import { ROLE_PERMISSIONS } from "@raderah/shared";
import { FILE_CATS, FILE_FORMATS, type EduFile } from "../lib/learn";
import { ARTICLE_CATS, type Article } from "../lib/articles";
import { toArticle } from "../lib/library";
import { fa, jDate, uid } from "../lib/data";
import { ApiError, api, apiPaged } from "../lib/api";
import { useStore, type LibraryFile } from "../lib/store";
import { useAuth } from "../lib/auth";
import {
  Avatar, IcBell, IcBook, IcCap, IcChart, IcCheck, IcDownload, IcEdit, IcFile, IcLock,
  IcMsg, IcNews, IcOut, IcPlus, IcShield, IcTrash, IcUsers, IcX, Modal, Stars,
} from "../lib/ui";
import { AuditTab, EnrolmentsTab, FinanceTab, LicencesTab, MessagesTab, NotificationsTab, OverviewTab, SettingsTab } from "./admin/Tabs";
import AutoTopicsPanel from "./admin/AutoTopicsPanel";

type Tab = "overview" | "users" | "courses" | "files" | "articles" | "reviews" | "enrolments" | "licences" | "finance" | "settings" | "audit" | "messages" | "notifications";
/** the permission a staff member needs to see a tab (the API re-checks every route) */
const TAB_PERMISSION: Record<Tab, Permission> = {
  overview: "users.read", users: "users.read", courses: "content.read", files: "content.read", articles: "content.read",
  reviews: "reviews.moderate", enrolments: "enrollments.manage", licences: "licenses.manage", finance: "finance.read",
  settings: "settings.read", audit: "audit.read", messages: "messages.manage",
  notifications: "notifications.manage",
};

const TABS: { id: Tab; label: string; ic: React.ReactNode }[] = [
  { id: "overview", label: "آمار کلی", ic: <IcChart className="h-5 w-5" /> },
  { id: "users", label: "کاربران", ic: <IcUsers className="h-5 w-5" /> },
  { id: "courses", label: "دوره‌ها", ic: <IcCap className="h-5 w-5" /> },
  { id: "files", label: "فایل‌ها", ic: <IcFile className="h-5 w-5" /> },
  { id: "articles", label: "مقالات", ic: <IcNews className="h-5 w-5" /> },
  { id: "reviews", label: "نظرات", ic: <IcMsg className="h-5 w-5" /> },
  { id: "enrolments", label: "ثبت‌نام‌ها", ic: <IcCap className="h-5 w-5" /> },
  { id: "licences", label: "مجوزهای پخش", ic: <IcLock className="h-5 w-5" /> },
  { id: "finance", label: "مالی", ic: <IcShield className="h-5 w-5" /> },
  { id: "settings", label: "تنظیمات", ic: <IcChart className="h-5 w-5" /> },
  { id: "audit", label: "گزارش‌ها", ic: <IcNews className="h-5 w-5" /> },
  { id: "messages", label: "پیام‌ها", ic: <IcMsg className="h-5 w-5" /> },
  { id: "notifications", label: "اطلاعیه‌ها", ic: <IcBell className="h-5 w-5" /> },
];

const ROLE_LABEL: Record<Role, string> = { STUDENT: "دانش‌آموز", EDITOR: "ویرایشگر", ADMIN: "مدیر", SUPER_ADMIN: "مدیر ارشد" };
const COURSE_STATUS_LABEL: Record<CourseDto["status"], string> = { DRAFT: "پیش‌نویس", PUBLISHED: "منتشرشده", ARCHIVED: "بایگانی" };
const REVIEW_STATUS_LABEL: Record<ReviewStatus, string> = { PENDING: "در انتظار تأیید", APPROVED: "منتشرشده", REJECTED: "ردشده" };
const lines = (v: string) => v.split("\n").map((x) => x.trim()).filter(Boolean);
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;

/* فرم دوره — همهٔ فیلدهایی که در اسکیمای سرور (courseUpsertSchema) هستند */
interface CourseForm {
  id: string; isNew: boolean;
  title: string; majorId: string; catId: string;
  instructor: string; instructorBio: string; hours: number;
  provider: string; certificate: string; platform: string; link: string;
  intro: string; outcomesText: string; audienceText: string;
  price: number; status: CourseDto["status"];
  /** SpotPlayer course ids, comma separated (empty = no hosted video) */
  spotIdsText: string;
}
const fromCourse = (c: CourseDto): CourseForm => ({
  id: c.id, isNew: false, title: c.title, majorId: c.majorId, catId: c.catId,
  instructor: c.instructor, instructorBio: c.instructorBio, hours: c.hours,
  provider: c.provider, certificate: c.certificate, platform: c.platform, link: c.link,
  intro: c.intro, outcomesText: c.outcomes.join("\n"), audienceText: c.audience.join("\n"),
  price: c.price, status: c.status, spotIdsText: c.spotCourseIds.join(", "),
});

export default function Admin() {
  const { state, user, ready, logout, moderateReview, refreshCatalog, majors, getMajor, courses, saveFile, delFile, saveArticle, delArticle, toast } = useStore();
  const { user: principal } = useAuth();
  const role = principal?.role ?? "STUDENT";
  const visibleTabs = TABS.filter((t) => (ROLE_PERMISSIONS[role] as readonly Permission[]).includes(TAB_PERMISSION[t.id]));
  const nav = useNavigate();
  const [tab, setTab] = useState<Tab>("overview");

  /* دادهٔ سرور */
  const [users, setUsers] = useState<AdminUserListItemDto[]>([]);
  const [usersTotal, setUsersTotal] = useState<number | null>(null);
  const [userQuery, setUserQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<"ALL" | Role>("ALL");
  const [adminCourses, setAdminCourses] = useState<CourseDto[]>([]);
  const [reviews, setReviews] = useState<ReviewDto[]>([]);
  const [reviewFilter, setReviewFilter] = useState<"ALL" | ReviewStatus>("ALL");
  const [pendingCount, setPendingCount] = useState(0);
  const [rejecting, setRejecting] = useState<ReviewDto | null>(null);
  const [lessonsFor, setLessonsFor] = useState<CourseDto | null>(null);
  /* فایل آپلودی (اختیاری) در مودال فایل */
  const [pendingUpload, setPendingUpload] = useState<{ data: ArrayBuffer; contentType: string; fileName: string } | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  /* فرم دوره */
  const [courseForm, setCourseForm] = useState<CourseForm | null>(null);
  /* فرم فایل */
  const [fileForm, setFileForm] = useState<LibraryFile | null>(null);
  const [fileIsNew, setFileIsNew] = useState(false);
  /* فرم مقاله */
  const [articleForm, setArticleForm] = useState<Article | null>(null);
  const [articleIsNew, setArticleIsNew] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    try { await fn(); } catch (e) { toast((e as ApiError).message || "درخواست انجام نشد.", "err"); }
  };

  const loadCourses = async () => {
    const c = await apiPaged<CourseDto>("content/courses", { query: { page: 1, pageSize: 100 } });
    setAdminCourses(c.items);
  };
  const loadReviews = async () => {
    const r = await apiPaged<ReviewDto>("admin/reviews", { query: { page: 1, pageSize: 100, status: reviewFilter === "ALL" ? undefined : reviewFilter } });
    setReviews(r.items);
    if (reviewFilter !== "PENDING") {
      const p = await apiPaged<ReviewDto>("admin/reviews", { query: { page: 1, pageSize: 1, status: "PENDING" } });
      setPendingCount(p.meta.total);
    } else setPendingCount(r.meta.total);
  };

  /* آمار کلی */
  /* آمار و نشان نظرات: با هر بازدید بخش آمار تازه می‌شوند؛ فهرست دوره‌ها برای چند بخش لازم است */
  useEffect(() => {
    if (tab !== "overview") return;
    void run(async () => {
      const [u, r] = await Promise.all([
        apiPaged<AdminUserListItemDto>("users", { query: { pageSize: 1 } }),
        apiPaged<ReviewDto>("admin/reviews", { query: { pageSize: 1, status: "PENDING" } }),
      ]);
      setUsersTotal(u.meta.total); setPendingCount(r.meta.total);
    });
    void run(loadCourses);
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps

  /* فهرست کاربران */
  useEffect(() => {
    if (tab !== "users") return;
    void run(async () => {
      const r = await apiPaged<AdminUserListItemDto>("users", { query: { page: 1, pageSize: 100, q: userQuery.trim() || undefined, role: roleFilter === "ALL" ? undefined : roleFilter } });
      setUsers(r.items); setUsersTotal(r.meta.total);
    });
  }, [tab, userQuery, roleFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  /* نظرات */
  useEffect(() => {
    if (tab !== "reviews") return;
    void run(loadReviews);
  }, [tab, reviewFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!ready) return null;
  if (!user) return <Navigate to="/staff/login" replace />;
  if (user.role !== "admin") return <Navigate to="/dashboard" replace />;
  if (!visibleTabs.some((t) => t.id === tab)) setTab(visibleTabs[0]?.id ?? "courses");

  /* ---------- کاربران ---------- */
  const toggleBlock = (u: AdminUserListItemDto) =>
    run(async () => {
      const next = u.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
      const saved = await api<AdminUserListItemDto>(`users/${u.id}`, { method: "PATCH", body: { status: next } });
      setUsers((list) => list.map((x) => (x.id === u.id ? saved : x)));
      toast(next === "SUSPENDED" ? `حساب ${u.fullName} مسدود شد.` : `حساب ${u.fullName} آزاد شد.`, "info");
    });

  /* ---------- دوره ---------- */
  const openCourse = (c?: CourseDto) => {
    if (c) { setCourseForm(fromCourse(c)); return; }
    const first = majors[0];
    setCourseForm({
      id: "", isNew: true, title: "", majorId: first?.id ?? "", catId: first?.cats[0]?.slug ?? "",
      hours: 40, instructor: "", instructorBio: "", provider: "شرکت ایپکو ایران‌خودرو",
      certificate: "دارای مدرک معتبر از ایران‌خودرو", platform: "Roomit (رومیت)",
      link: "", intro: "", outcomesText: "", audienceText: "", price: 0, status: "DRAFT", spotIdsText: "",
    });
  };

  const changeCourseMajor = (majorId: string) =>
    setCourseForm((f) => (f ? { ...f, majorId, catId: getMajor(majorId)?.cats[0]?.slug ?? "" } : f));

  const submitCourse = () =>
    run(async () => {
      if (!courseForm) return;
      const f = courseForm;
      const body = {
        title: f.title.trim(), majorId: f.majorId, catId: f.catId,
        hours: f.hours, instructor: f.instructor.trim(), instructorBio: f.instructorBio.trim(),
        provider: f.provider.trim(), certificate: f.certificate.trim(), platform: f.platform.trim(),
        link: f.link.trim(), intro: f.intro.trim(),
        outcomes: lines(f.outcomesText), audience: lines(f.audienceText),
        price: f.price, status: f.status,
        spotCourseIds: f.spotIdsText.split(/[،,]/).map((x) => x.trim()).filter(Boolean),
      };
      if (f.isNew) await api<CourseDto>("content/courses", { method: "POST", body: { ...body, id: f.id.trim().toLowerCase() } });
      else await api<CourseDto>(`content/courses/${f.id}`, { method: "PATCH", body });
      await refreshCatalog();
      await loadCourses();
      toast(f.isNew ? "دوره ساخته شد." : "دوره ذخیره شد.");
      setCourseForm(null);
    });

  const removeCourse = (c: CourseDto) =>
    run(async () => {
      await api(`content/courses/${c.id}`, { method: "DELETE" });
      await refreshCatalog();
      await loadCourses();
      toast("دوره حذف شد.", "info");
    });

  /* ---------- فایل ---------- */
  const onDelete = async (what: "file" | "article", run: () => Promise<string | null>) => {
    const err = await run();
    if (err) toast(err, "err");
  };

  const openFile = (f?: LibraryFile) => {
    setPendingUpload(null);
    if (f) {
      // the public list never carries the external link: fetch it for editing
      const id = f.id;
      setFileForm({ ...f, url: "" });
      setFileIsNew(false);
      void api<FileDto & { externalUrl: string | null }>(`files/${id}/detail`)
        .then((d) => setFileForm((x) => (x && x.id === id ? { ...x, url: d.externalUrl ?? "" } : x)))
        .catch((e: ApiError) => toast(e.message || "خواندن مشخصات فایل ممکن نشد.", "err"));
    }
    else {
      setFileIsNew(true);
      setFileForm({ id: uid(), title: "", desc: "", category: FILE_CATS[0], format: FILE_FORMATS[0], size: "", url: "", createdAt: Date.now(), visibility: "PUBLIC" });
    }
  };

  /* ---------- مقاله ---------- */
  const openArticle = (a?: Article) => {
    if (a) {
      setArticleIsNew(false);
      // the LIST never carries the body (reading stats are stored columns now) — the editor
      // opens with the real body fetched from the detail endpoint, or editing showed an empty
      // editor whose save would overwrite the real body with "" / a 20-char stub
      setArticleForm({ ...a });
      const id = a.id;
      void api<ArticleDto>(`articles/${encodeURIComponent(id)}`)
        .then((d) =>
          setArticleForm((x) =>
            x && x.id === id
              ? {
                  ...x,
                  // toArticle() re-maps the fresh DTO wholesale (status, kicker, covers, …)
                  ...toArticle(d),
                }
              : x,
          ),
        )
        .catch((e: ApiError) => toast(e.message || "خواندن متن مقاله ممکن نشد.", "err"));
    } else {
      setArticleIsNew(true);
      setArticleForm({ id: uid(), title: "", intro: "", body: "", author: "", authorRole: "", category: ARTICLE_CATS[0], date: Date.now(), tags: [] });
    }
  };

  /* ---------- نظرات ---------- */
  const decide = async (r: ReviewDto, status: "APPROVED" | "REJECTED", reason?: string) => {
    const err = await moderateReview(r.id, status, reason);
    if (err) { toast(err, "err"); return; }
    toast(status === "APPROVED" ? "نظر تأیید و منتشر شد." : "نظر رد شد.", "info");
    setRejecting(null); setRejectReason("");
    await loadReviews();
  };

  const orDash = (n: number | null) => (n === null ? "—" : fa(n));

  return (
    <section className="mx-auto min-h-screen max-w-7xl px-4 pb-24 pt-24 sm:px-6">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-3 font-display text-3xl text-slate-50 sm:text-4xl">
            پنل مدیریت
            <span className="rounded-full bg-coral/12 px-3 py-1 text-xs font-black text-coral">{ROLE_LABEL[role] ?? role}</span>
          </h1>
          <p className="mt-1 text-sm text-slate-500">مدیریت دوره‌ها، ثبت‌نام‌ها، مالی، کاربران و گزارش‌های رَدِ راه — فقط بخش‌هایی که به نقش تو اجازه داده شده</p>
        </div>
        <button onClick={() => { logout(); nav("/"); }} className="btn-ghost"><IcOut className="h-4 w-4" /> خروج</button>
      </div>

      <div className="grid min-w-0 grid-cols-1 gap-8 lg:grid-cols-[230px_minmax(0,1fr)]">
        <aside className="flex min-w-0 gap-2 overflow-x-auto lg:flex-col lg:overflow-visible">
          {visibleTabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex shrink-0 cursor-pointer items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-bold transition ${
                tab === t.id ? "border-coral/50 bg-coral/10 text-coral" : "border-slate-800 bg-ink2/60 text-slate-400 hover:border-slate-600 hover:text-slate-200"
              }`}
            >
              <span className="flex items-center gap-3">{t.ic}{t.label}</span>
              {t.id === "reviews" && pendingCount > 0 && (
                <span className="rounded-full bg-saff px-2 py-0.5 text-[10px] font-black text-ink">{fa(pendingCount)}</span>
              )}
            </button>
          ))}
        </aside>

        <div className="min-w-0">
          {/* ===== آمار کلی ===== */}
          {tab === "overview" && <OverviewTab go={(t) => setTab(t as Tab)} toast={toast} />}

          {/* ===== کاربران ===== */}
          {tab === "users" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display text-2xl text-slate-100">کاربران ({orDash(usersTotal)})</h2>
                <div className="flex flex-wrap gap-2">
                  <input
                    value={userQuery}
                    onChange={(e) => setUserQuery(e.target.value)}
                    placeholder="جست‌وجوی نام، موبایل یا ایمیل…"
                    className="inp w-64"
                  />
                  <select
                    value={roleFilter}
                    onChange={(e) => setRoleFilter(e.target.value as "ALL" | Role)}
                    className="inp cursor-pointer"
                    aria-label="فیلتر نقش"
                  >
                    <option value="ALL">همهٔ نقش‌ها</option>
                    {(Object.keys(ROLE_LABEL) as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                  </select>
                </div>
              </div>
              <p className="rounded-xl border border-slate-800 bg-ink2/50 p-4 text-xs leading-6 text-slate-500">
                کاربران از سرور خوانده می‌شوند. شمارهٔ موبایل به‌صورت نمایشی و شماره‌ها بدون صفرِ اول نمایش داده می‌شوند؛ مسدودسازی، نشست‌های فعال کاربر را نیز پایان می‌دهد.
              </p>
              <div className="overflow-x-auto rounded-xl border border-slate-800 bg-ink2/70">
                <table className="w-full min-w-[720px] text-sm">
                  <thead>
                    <tr className="border-b border-slate-800 text-right text-xs text-slate-500">
                      <th className="p-4 font-bold">کاربر</th>
                      <th className="p-4 font-bold">نقش</th>
                      <th className="p-4 font-bold">ورود دومرحله‌ای</th>
                      <th className="p-4 font-bold">عضویت</th>
                      <th className="p-4 font-bold">آخرین ورود</th>
                      <th className="p-4 font-bold">وضعیت</th>
                      <th className="p-4 font-bold">عملیات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {users.map((u) => (
                      <tr key={u.id} className="transition hover:bg-ink">
                        <td className="p-4">
                          <div className="flex items-center gap-3">
                            <Avatar name={u.fullName} className="h-9 w-9 text-xs" />
                            <div>
                              <p className="font-black text-slate-100">{u.fullName}</p>
                              <p className="text-[11px] text-slate-500" dir="ltr">{u.phone ?? u.email ?? "—"}</p>
                            </div>
                          </div>
                        </td>
                        <td className="p-4 text-xs text-slate-300">{ROLE_LABEL[u.role]}</td>
                        <td className="p-4 text-xs text-slate-300">{u.mfaEnabled ? <span className="text-turq">فعال</span> : <span className="text-slate-500">خاموش</span>}</td>
                        <td className="p-4 text-xs text-slate-500">{jDate(new Date(u.createdAt).getTime())}</td>
                        <td className="p-4 text-xs text-slate-500">{u.lastLoginAt ? jDate(new Date(u.lastLoginAt).getTime()) : "هنوز وارد نشده"}</td>
                        <td className="p-4">
                          {u.status === "SUSPENDED"
                            ? <span className="rounded-full bg-coral/12 px-2.5 py-1 text-[10px] font-black text-coral">مسدود</span>
                            : <span className="rounded-full bg-turq/12 px-2.5 py-1 text-[10px] font-black text-turq">فعال</span>}
                        </td>
                        <td className="p-4">
                          <button
                            onClick={() => void toggleBlock(u)}
                            disabled={u.id === user.id}
                            className={`cursor-pointer rounded-lg border p-2 transition disabled:cursor-not-allowed disabled:opacity-40 ${u.status === "SUSPENDED" ? "border-turq/50 text-turq" : "border-slate-700 text-slate-400 hover:border-coral hover:text-coral"}`}
                            title={u.id === user.id ? "وضعیت حساب خودت را نمی‌توانی تغییر دهی" : u.status === "SUSPENDED" ? "آزادسازی" : "مسدودسازی"}
                          >
                            {u.status === "SUSPENDED" ? <IcCheck className="h-4 w-4" /> : <IcX className="h-4 w-4" />}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {users.length === 0 && <p className="p-8 text-center text-sm text-slate-500">کاربری با این شرایط پیدا نشد.</p>}
              </div>
            </div>
          )}

          {/* ===== دوره‌ها ===== */}
          {tab === "courses" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display text-2xl text-slate-100">مدیریت دوره‌ها ({fa(adminCourses.length)})</h2>
                <button onClick={() => openCourse()} className="btn-saff py-2 text-sm"><IcPlus className="h-4 w-4" /> دورهٔ جدید</button>
              </div>
              <p className="rounded-xl border border-slate-800 bg-ink2/50 p-4 text-xs leading-6 text-slate-500">
                دوره‌های «منتشرشده» بلافاصله در سایت دیده می‌شوند؛ «پیش‌نویس» و «بایگانی» فقط در همین پنل نمایش داده می‌شوند.
                لینک کلاس رومیت را در فیلد «لینک کلاس در رومیت» قرار دهید؛ این لینک فقط برای ثبت‌نام‌شدگان فعال دوره نشان داده می‌شود و در
                پاسخ‌های عمومی (کاتالوگ، صفحهٔ دوره برای بازدیدکننده) هرگز منتشر نمی‌شود. تا ثبت لینک، جای آن «به‌زودی» است. دوره‌ای که ثبت‌نام دارد قابل حذف نیست.
              </p>
              <div className="space-y-3 overflow-x-auto">
                {adminCourses.map((c) => {
                  const major = getMajor(c.majorId);
                  return (
                    <div key={c.id} className="flex min-w-[650px] items-center gap-4 rounded-xl border border-slate-800 bg-ink2/70 p-4">
                      <span className="rounded-full bg-turq/12 px-2.5 py-1 text-[11px] font-black text-turq">{major?.title ?? c.majorId}</span>
                      <span className={`rounded-full px-2.5 py-1 text-[11px] font-black ${c.status === "PUBLISHED" ? "bg-turq/12 text-turq" : c.status === "ARCHIVED" ? "bg-coral/12 text-coral" : "bg-saff/12 text-saff"}`}>
                        {COURSE_STATUS_LABEL[c.status]}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="font-black text-slate-100">{c.title}</p>
                        <p className="text-[11px] text-slate-500">
                          {c.instructor} · {fa(c.hours)} ساعت · {c.provider} · {c.price > 0 ? `${fa(c.price)} تومان` : "بدون قیمت اعلام‌شده"}
                          {c.hasLink ? " · لینک کلاس رومیت ثبت شده" : " · لینک کلاس: به‌زودی"}
                        </p>
                      </div>
                      <button onClick={() => setLessonsFor(c)} className="cursor-pointer rounded-lg border border-slate-700 p-2 text-slate-400 transition hover:border-turq hover:text-turq" title="درس‌ها">
                        <IcBook className="h-4 w-4" />
                      </button>
                      <button onClick={() => openCourse(c)} className="cursor-pointer rounded-lg border border-slate-700 p-2 text-slate-400 transition hover:border-turq hover:text-turq" title="ویرایش">
                        <IcEdit className="h-4 w-4" />
                      </button>
                      <button onClick={() => void removeCourse(c)} className="cursor-pointer rounded-lg border border-slate-700 p-2 text-slate-400 transition hover:border-coral hover:text-coral" title="حذف">
                        <IcTrash className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
                {adminCourses.length === 0 && (
                  <p className="rounded-xl border border-dashed border-slate-700 p-10 text-center text-slate-500">دوره‌ای ثبت نشده.</p>
                )}
              </div>

              {/* حوزه‌های دوره‌های تخصصی خودرو (خانه و /auto) — از پایگاه داده */}
              <AutoTopicsPanel courses={adminCourses} toast={toast} canManage={(ROLE_PERMISSIONS[role] as readonly Permission[]).includes("content.manage")} />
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
                «فایل‌های آموزشی» نمایش داده می‌شود. <span className="mr-1 font-bold text-saff">فایل‌ها و مقالات در پایگاه داده ذخیره می‌شوند و بلافاصله در سایت منتشر می‌شوند.</span>
              </p>
              <div className="space-y-3 overflow-x-auto">
                {state.files.map((f) => (
                  <div key={f.id} className="flex min-w-[650px] items-center gap-4 rounded-xl border border-slate-800 bg-ink2/70 p-4">
                    <span className="rounded-full bg-pine/60 px-2.5 py-1 text-[11px] font-black text-turq">{f.category}</span>
                    {f.visibility === "RESTRICTED" && <span className="rounded-full bg-saff/12 px-2.5 py-1 text-[11px] font-black text-saff">فقط ثبت‌نام‌شدگان دوره</span>}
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
                    <button onClick={() => void onDelete("file", () => delFile(f.id))} className="cursor-pointer rounded-lg border border-slate-700 p-2 text-slate-400 transition hover:border-coral hover:text-coral" title="حذف">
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
                و پیوند با «[متن](نشانی)». زمان مطالعه و فهرست مطالب به‌صورت خودکار محاسبه می‌شوند. <span className="mr-1 font-bold text-saff">فایل‌ها و مقالات در پایگاه داده ذخیره می‌شوند و بلافاصله در سایت منتشر می‌شوند.</span>
              </p>
              <div className="space-y-3 overflow-x-auto">
                {state.articles.map((a) => (
                  <div key={a.id} className="flex min-w-[650px] items-center gap-4 rounded-xl border border-slate-800 bg-ink2/70 p-4">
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
                    <button onClick={() => void onDelete("article", () => delArticle(a.id))} className="cursor-pointer rounded-lg border border-slate-700 p-2 text-slate-400 transition hover:border-coral hover:text-coral" title="حذف">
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
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display text-2xl text-slate-100">مدیریت نظرات ({fa(reviews.length)})</h2>
                <select
                  value={reviewFilter}
                  onChange={(e) => setReviewFilter(e.target.value as "ALL" | ReviewStatus)}
                  className="inp cursor-pointer"
                  aria-label="فیلتر وضعیت نظر"
                >
                  <option value="ALL">همهٔ نظرات</option>
                  {Object.entries(REVIEW_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              {reviews.length === 0 && <p className="rounded-xl border border-dashed border-slate-700 p-10 text-center text-slate-500">نظری با این شرایط ثبت نشده.</p>}
              {reviews.map((r) => {
                const pending = r.status === "PENDING";
                return (
                  <div key={r.id} className={`rounded-xl border p-5 ${pending ? "border-saff/40 bg-saff/5" : "border-slate-800 bg-ink2/70"}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-3">
                        <Avatar name={r.userName} className="h-9 w-9 text-xs" />
                        <div>
                          <p className="text-sm font-black text-slate-100">{r.userName} <span className="mr-1 text-[11px] font-normal text-slate-500">→ {r.courseTitle ?? "دورهٔ حذف‌شده"}</span></p>
                          <p className="text-[11px] text-slate-600">{jDate(new Date(r.createdAt).getTime())} · {REVIEW_STATUS_LABEL[r.status]}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Stars value={r.rating} size="w-3.5 h-3.5" />
                        {r.status !== "APPROVED" && (
                          <button
                            onClick={() => void decide(r, "APPROVED")}
                            className="cursor-pointer rounded-lg border border-turq/50 bg-turq/10 px-3 py-1.5 text-[11px] font-black text-turq transition hover:bg-turq/20"
                          >
                            تأیید و انتشار
                          </button>
                        )}
                        {r.status !== "REJECTED" && (
                          <button
                            onClick={() => { setRejecting(r); setRejectReason(""); }}
                            className="cursor-pointer rounded-lg border border-slate-600 px-3 py-1.5 text-[11px] font-black text-slate-400 transition hover:border-saff hover:text-saff"
                          >
                            رد
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="mt-3 text-sm leading-7 text-slate-400">{r.comment}</p>
                    {r.status === "REJECTED" && r.rejectReason && (
                      <p className="mt-2 rounded-lg bg-coral/10 px-3 py-2 text-xs leading-6 text-coral">دلیل رد: {r.rejectReason}</p>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* ===== پیام‌ها ===== */}
          {/* ===== ثبت‌نام‌ها / مجوزها / مالی / تنظیمات / گزارش‌ها (فاز ۶) ===== */}
          {tab === "enrolments" && <EnrolmentsTab courses={adminCourses} toast={toast} />}
          {tab === "licences" && <LicencesTab courses={adminCourses} toast={toast} />}
          {tab === "finance" && <FinanceTab toast={toast} />}
          {tab === "settings" && <SettingsTab toast={toast} />}
          {tab === "audit" && <AuditTab />}
          {/* ===== پیام‌ها / اعلان‌ها (فاز ۷) ===== */}
          {tab === "messages" && <MessagesTab toast={toast} />}
          {tab === "notifications" && <NotificationsTab courses={adminCourses} toast={toast} />}
        </div>
      </div>

      {/* مودال ویرایش دوره */}
      <Modal open={!!courseForm} onClose={() => setCourseForm(null)} title={courseForm?.isNew ? "دورهٔ جدید" : "ویرایش دوره"} wide>
        {courseForm && (
          <div className="space-y-4">
            {courseForm.isNew && (
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-400">نشانی دوره (حروف کوچک انگلیسی، عدد و خط تیره — بعداً تغییر نمی‌کند)</span>
                <input value={courseForm.id} onChange={(e) => setCourseForm({ ...courseForm, id: e.target.value.toLowerCase() })} className="inp" dir="ltr" placeholder="engine-cooling-basics" />
              </label>
            )}
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">عنوان دوره</span>
              <input value={courseForm.title} onChange={(e) => setCourseForm({ ...courseForm, title: e.target.value })} className="inp" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-400">رشتهٔ مهندسی</span>
                <select value={courseForm.majorId} onChange={(e) => changeCourseMajor(e.target.value)} className="inp cursor-pointer">
                  {majors.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-400">شاخهٔ تخصصی</span>
                <select value={courseForm.catId} onChange={(e) => setCourseForm({ ...courseForm, catId: e.target.value })} className="inp cursor-pointer">
                  {(getMajor(courseForm.majorId)?.cats ?? []).map((c) => <option key={c.slug} value={c.slug}>{c.title}</option>)}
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
                <span className="mb-1.5 block text-xs font-bold text-slate-400">قیمت (تومان — ۰ یعنی هنوز اعلام نشده و ثبت‌نام بدون پرداخت انجام می‌شود)</span>
                <input value={courseForm.price} onChange={(e) => setCourseForm({ ...courseForm, price: +e.target.value.replace(/[^\d]/g, "") || 0 })} className="inp" dir="ltr" inputMode="numeric" />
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
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-400">وضعیت</span>
                <select value={courseForm.status} onChange={(e) => setCourseForm({ ...courseForm, status: e.target.value as CourseDto["status"] })} className="inp cursor-pointer">
                  {Object.entries(COURSE_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
            </div>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">شناسه‌های دوره در اسپات‌پلیر (با ویرگول — خالی = بدون ویدئوی میزبان‌شده)</span>
              <input value={courseForm.spotIdsText} onChange={(e) => setCourseForm({ ...courseForm, spotIdsText: e.target.value })} className="inp" dir="ltr" placeholder="5d2ee35bcddc092a304ae5eb" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">لینک کلاس در رومیت (خالی = «به‌زودی» — فقط برای ثبت‌نام‌شدگان فعال نمایش داده می‌شود)</span>
              <input value={courseForm.link} onChange={(e) => setCourseForm({ ...courseForm, link: e.target.value })} className="inp" dir="ltr" placeholder="https://…" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">معرفی دوره</span>
              <textarea value={courseForm.intro} onChange={(e) => setCourseForm({ ...courseForm, intro: e.target.value })} rows={3} className="inp resize-none" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">محورهای آموزشی (هر خط یک مورد)</span>
              <textarea value={courseForm.outcomesText} onChange={(e) => setCourseForm({ ...courseForm, outcomesText: e.target.value })} rows={4} className="inp resize-none" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">مخاطبان دوره (هر خط یک مورد)</span>
              <textarea value={courseForm.audienceText} onChange={(e) => setCourseForm({ ...courseForm, audienceText: e.target.value })} rows={4} className="inp resize-none" />
            </label>
            <div className="flex gap-2 border-t border-slate-800 pt-4">
              <button
                onClick={() => {
                  if (courseForm.title.trim().length < 3) { toast("عنوان دوره را بنویس.", "err"); return; }
                  if (courseForm.instructor.trim().length < 2) { toast("نام مدرس را بنویس.", "err"); return; }
                  if (courseForm.isNew && !SLUG_RE.test(courseForm.id.trim())) { toast("نشانی دوره باید فقط حروف کوچک انگلیسی، عدد و خط تیره باشد (حداقل ۲ نویسه).", "err"); return; }
                  void submitCourse();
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
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-400">دسترسی دانلود</span>
                <select value={fileForm.visibility ?? "PUBLIC"} onChange={(e) => setFileForm({ ...fileForm, visibility: e.target.value as "PUBLIC" | "RESTRICTED", courseId: e.target.value === "PUBLIC" ? undefined : fileForm.courseId })} className="inp cursor-pointer">
                  <option value="PUBLIC">همه (عمومی)</option>
                  <option value="RESTRICTED">فقط ثبت‌نام‌شدگان یک دوره</option>
                </select>
              </label>
              {fileForm.visibility === "RESTRICTED" && (
                <label className="block">
                  <span className="mb-1.5 block text-xs font-bold text-slate-400">دورهٔ لازم برای دانلود</span>
                  <select value={fileForm.courseId ?? ""} onChange={(e) => setFileForm({ ...fileForm, courseId: e.target.value })} className="inp cursor-pointer">
                    <option value="">— انتخاب کن —</option>
                    {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                  </select>
                </label>
              )}
            </div>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">آپلود فایل (اختیاری — تا ۲۵ مگابایت؛ اگر فایلی انتخاب کنی لینک لازم نیست)</span>
              <input
                type="file"
                className="inp cursor-pointer file:ml-3 file:cursor-pointer file:rounded-lg file:border-0 file:bg-turq/15 file:px-3 file:py-1 file:text-turq"
                onChange={(e) => {
                  const picked = e.target.files?.[0];
                  if (!picked) { setPendingUpload(null); return; }
                  if (picked.size > 25 * 1024 * 1024) { toast("فایل بزرگ‌تر از ۲۵ مگابایت است.", "err"); e.target.value = ""; return; }
                  void picked.arrayBuffer().then((data) =>
                    setPendingUpload({ data, contentType: picked.type || "application/octet-stream", fileName: picked.name }),
                  );
                }}
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">لینک دانلود فایل</span>
              <input value={fileForm.url} onChange={(e) => setFileForm({ ...fileForm, url: e.target.value })} className="inp" dir="ltr" placeholder="https://…" />
            </label>
            <div className="flex gap-2 border-t border-slate-800 pt-4">
              <button
                onClick={() => {
                  if (fileForm.title.trim().length < 3) { toast("عنوان فایل را بنویس.", "err"); return; }
                  if (!pendingUpload && !fileForm.url.trim()) { toast("خود فایل را انتخاب کن یا لینک دانلود آن را بنویس.", "err"); return; }
                  if (fileForm.visibility === "RESTRICTED" && !fileForm.courseId) { toast("فایل محدود باید به یک دوره وصل باشد؛ دوره را انتخاب کن.", "err"); return; }
                  void (async () => {
                    const err = await saveFile(fileForm, pendingUpload ?? undefined);
                    if (err) { toast(err, "err"); return; }
                    setFileForm(null);
                  })();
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
                  void (async () => {
                    const err = await saveArticle(articleForm);
                    if (err) { toast(err, "err"); return; }
                    setArticleForm(null);
                  })();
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

      {/* مودال درس‌ها */}
      <LessonsModal
        key={lessonsFor?.id ?? "none"}
        course={lessonsFor}
        onClose={() => setLessonsFor(null)}
        onSaved={async () => { await refreshCatalog(); await loadCourses(); }}
      />

      {/* مودال رد نظر */}
      <Modal open={!!rejecting} onClose={() => setRejecting(null)} title="رد نظر">
        {rejecting && (
          <div className="space-y-4">
            <p className="text-sm leading-7 text-slate-400">
              نظر {rejecting.userName} دربارهٔ «{rejecting.courseTitle ?? "دوره"}» رد می‌شود و به دانش‌آموز نمایش داده نمی‌شود. دلیل رد را بنویس تا در «نظرات من» او دیده شود.
            </p>
            <textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              rows={3}
              maxLength={200}
              placeholder="مثلاً: نظر فقط دربارهٔ پشتیبانی است، نه محتوای دوره."
              className="inp resize-none"
            />
            <div className="flex gap-2 border-t border-slate-800 pt-4">
              <button
                onClick={() => {
                  if (rejectReason.trim().length < 3) { toast("دلیل رد را بنویس (حداقل ۳ نویسه).", "err"); return; }
                  void decide(rejecting, "REJECTED", rejectReason.trim());
                }}
                className="btn-saff flex-1 justify-center"
              >
                ثبت و رد نظر
              </button>
              <button onClick={() => setRejecting(null)} className="btn-ghost">انصراف</button>
            </div>
          </div>
        )}
      </Modal>

      <div className="mt-10 text-center text-xs text-slate-600">
        <Link to="/" className="transition hover:text-turq">بازگشت به سایت ←</Link>
      </div>
    </section>
  );
}

/* ---------- ویرایشگر درس‌های یک دوره (فهرست کامل جایگزین می‌شود) ---------- */
interface LessonRow {
  id?: string; title: string; kind: CourseItemKind; durationSec: number; spotItemId: string; externalUrl: string; isPublished: boolean;
}
const emptyRow = (): LessonRow => ({ title: "", kind: "VIDEO", durationSec: 0, spotItemId: "", externalUrl: "", isPublished: false });
const KIND_LABEL: Record<CourseItemKind, string> = { VIDEO: "ویدئو (اسپات‌پلیر)", SESSION: "جلسه (پیوند)", FILE: "فایل (پیوند)", QUIZ: "آزمون (پیوند)" };

function LessonsModal({ course, onClose, onSaved }: { course: CourseDto | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const { toast } = useStore();
  const [rows, setRows] = useState<LessonRow[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!course) return;
    setStatus("loading");
    apiPaged<CourseItemDto>("content/courses/" + course.id + "/items", { query: { pageSize: 100 } })
      .then((r) => {
        const rows = r.items.map((i) => ({ id: i.id, title: i.title, kind: i.kind, durationSec: i.durationSec, spotItemId: i.spotItemId ?? "", externalUrl: i.externalUrl ?? "", isPublished: i.isPublished }));
        setRows(rows);
        setStatus("ready");
      })
      .catch((e: ApiError) => { toast(e.message, "err"); setStatus("error"); });
  }, [course?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = (idx: number, p: Partial<LessonRow>) => setRows((r) => r.map((x, i) => (i === idx ? { ...x, ...p } : x)));

  const save = async () => {
    if (!course) return;
    if (rows.some((r) => r.title.trim().length < 2)) { toast("عنوان هر درس حداقل ۲ نویسه باشد.", "err"); return; }
    if (rows.some((r) => r.spotItemId && r.kind !== "VIDEO")) { toast("فقط درس‌های ویدئو می‌توانند شناسهٔ اسپات‌پلیر داشته باشند.", "err"); return; }
    if (!course.spotCourseIds.length && rows.some((r) => r.spotItemId)) { toast("اول در فرم دوره، شناسهٔ دورهٔ اسپات‌پلیر را ثبت کن.", "err"); return; }
    setBusy(true);
    try {
      await api(`content/courses/${course.id}/items`, {
        method: "PUT",
        body: { items: rows.map((r) => ({ id: r.id, title: r.title.trim(), kind: r.kind, durationSec: r.durationSec, spotItemId: r.spotItemId.trim() || undefined, externalUrl: r.externalUrl.trim() || undefined, isPublished: r.isPublished })) },
      });
      await onSaved();
      toast("درس‌های دوره ذخیره شد.");
      onClose();
    } catch (e) {
      toast((e as ApiError).message || "ذخیرهٔ درس‌ها ممکن نشد.", "err");
    }
    setBusy(false);
  };

  return (
    <Modal open={!!course} onClose={onClose} title={`درس‌های ${course?.title ?? ""}`} wide>
      {status === "loading" && <p className="text-sm text-slate-500">در حال بارگذاری…</p>}
      {status === "error" && <p className="text-sm text-coral">بارگذاری درس‌ها ممکن نشد.</p>}
      {status === "ready" && (
        <div className="space-y-4">
          <p className="rounded-xl border border-slate-800 bg-ink2/50 p-4 text-xs leading-6 text-slate-500">
            ترتیب درس‌ها همان ترتیب این فهرست است. برای ویدئوهای اسپات‌پلیر، شناسهٔ ویدئو را در ستون «شناسهٔ اسپات‌پلیر» بگذار (دوره باید در فرم دوره به اسپات‌پلیر وصل باشد)؛ برای فایل/جلسه/آزمون یک پیوند وارد کن. درس‌های «منتشرنشده» برای زبان‌آموز دیده نمی‌شوند.
            {!course?.spotCourseIds.length && <span className="mr-1 font-bold text-saff">این دوره هنوز به اسپات‌پلیر وصل نیست.</span>}
          </p>
          <div className="space-y-2 overflow-x-auto">
            {rows.map((r, idx) => (
              <div key={idx} className="grid min-w-[650px] grid-cols-[28px_minmax(0,1fr)_120px_96px_minmax(0,1fr)_auto] items-center gap-2 rounded-xl border border-slate-800 bg-ink p-2.5">
                <span className="text-center text-xs font-black text-slate-500">{fa(idx + 1)}</span>
                <input value={r.title} onChange={(e) => patch(idx, { title: e.target.value })} className="inp" placeholder="عنوان درس" />
                <select value={r.kind} onChange={(e) => patch(idx, { kind: e.target.value as CourseItemKind })} className="inp cursor-pointer" aria-label="نوع درس">
                  {(Object.keys(KIND_LABEL) as CourseItemKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                </select>
                <input value={r.durationSec || ""} onChange={(e) => patch(idx, { durationSec: +e.target.value || 0 })} className="inp" dir="ltr" inputMode="numeric" placeholder="مدت (ثانیه)" aria-label="مدت به ثانیه" />
                {r.kind === "VIDEO" ? (
                  <input value={r.spotItemId} onChange={(e) => patch(idx, { spotItemId: e.target.value })} className="inp" dir="ltr" placeholder="شناسهٔ ویدئو در اسپات‌پلیر" aria-label="شناسهٔ ویدئو در اسپات‌پلیر" />
                ) : (
                  <input value={r.externalUrl} onChange={(e) => patch(idx, { externalUrl: e.target.value })} className="inp" dir="ltr" placeholder="https://…" aria-label="پیوند" />
                )}
                <div className="flex items-center gap-2">
                  <label className="flex cursor-pointer items-center gap-1 text-[11px] font-bold text-slate-400">
                    <input type="checkbox" checked={r.isPublished} onChange={(e) => patch(idx, { isPublished: e.target.checked })} /> منتشر
                  </label>
                  <button onClick={() => setRows((x) => x.filter((_, i) => i !== idx))} className="cursor-pointer rounded-lg border border-slate-700 p-1.5 text-slate-400 transition hover:border-coral hover:text-coral" title="حذف درس">
                    <IcTrash className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
            {rows.length === 0 && <p className="rounded-lg bg-ink p-5 text-center text-sm text-slate-500">هنوز درسی ثبت نشده است.</p>}
          </div>
          <button onClick={() => setRows((r) => [...r, emptyRow()])} className="btn-ghost">
            <IcPlus className="h-4 w-4" /> درس جدید
          </button>
          <div className="flex gap-2 border-t border-slate-800 pt-4">
            <button onClick={() => void save()} disabled={busy} className="btn-saff flex-1 justify-center disabled:opacity-60">
              {busy ? "در حال ذخیره…" : `ذخیرهٔ ${fa(rows.length)} درس`}
            </button>
            <button onClick={onClose} className="btn-ghost">انصراف</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
