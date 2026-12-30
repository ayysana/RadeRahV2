import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { EnrollmentDto, PrincipalDto, ReviewDto, ReviewUpsertInput } from "@raderah/shared";
import type { Cat, Major, SpecialCourse } from "./courses";
import { FILES, type EduFile } from "./learn";
import { ARTICLES, type Article } from "./articles";
import { money, uid } from "./data";
import { ApiError, api } from "./api";
import { isStaff, useAuth } from "./auth";
import { useCatalog, toSpecialCourse, type CatalogStatus } from "./catalog";

/* ================= تایپ‌ها ================= */
export interface WalletTx {
  id: string;
  date: number;
  title: string;
  amount: number; /* مثبت = شارژ، منفی = خرید */
}
/* رکورد محلی هر حساب: فقط کیف پول (تا فاز ۵ در localStorage). هویت، ثبت‌نام‌ها و نظرات
   همیشه از سرور می‌آیند و با هر تغییر همگام می‌شوند. */
export interface User {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: "user" | "admin";
  balance: number;
  blocked?: boolean;
  enrolled: string[]; /* courseId[] — ثبت‌نام‌های فعّال از سرور */
  history: WalletTx[];
  joined: number;
}
export interface ContactMsg {
  id: string;
  name: string;
  email: string;
  subject: string;
  body: string;
  date: number;
}
interface State {
  users: User[];
  files: EduFile[];
  articles: Article[];
  messages: ContactMsg[];
  /* شناسهٔ مواردی که مدیریت ساخته یا ویرایش کرده — نسخهٔ مدیریت بر نسخهٔ مرجعِ کد مقدم است */
  editedIds: ContentFlags;
  /* شناسهٔ موارد مرجعی که مدیریت حذف کرده — حذف آن‌ها پس از بارگذاری مجدد هم پایدار می‌ماند */
  hidden: ContentFlags;
}

/* ================= ادغام دادهٔ مرجع و دادهٔ ذخیره‌شده (فایل‌ها و مقالات تا فاز ۴) ================= */
interface ContentFlags { files: string[]; articles: string[] }
const noFlags = (): ContentFlags => ({ files: [], articles: [] });

const mergeContent = <T extends { id: string }>(
  fresh: T[],
  saved: T[] | undefined,
  edited: string[],
  hidden: string[],
): T[] => {
  const editedSet = new Set(edited);
  const hiddenSet = new Set(hidden);
  const freshIds = new Set(fresh.map((x) => x.id));
  /* مواردی که مدیریت از صفر ساخته و در کد مرجع وجود ندارند */
  const adminMade = (Array.isArray(saved) ? saved : []).filter(
    (x) => !freshIds.has(x.id) && !hiddenSet.has(x.id),
  );
  const base = fresh
    .filter((x) => !hiddenSet.has(x.id))
    .map((x) => {
      const s = saved?.find((y) => y.id === x.id);
      return s && editedSet.has(x.id) ? s : x;
    });
  return [...adminMade, ...base];
};

/* ================= بذر داده ================= */
const NOW = Date.now();

/* حساب‌های نمایشیِ نسخه‌های پیش‌نمایش قبلی — دیگر وجود ندارند و از دادهٔ ذخیره‌شده حذف می‌شوند */
const LEGACY_DEMO_IDS = new Set(["u-admin", "u-demo", "u-3", "u-4"]);

const seedMessages: ContactMsg[] = [
  { id: uid(), name: "رضا قاسمی", email: "reza@gmail.com", subject: "سؤال دربارهٔ دوره‌های خودرو", body: "سلام، دورهٔ سیستم پیشران خودرو روی چه ساعتی از روز برگزار می‌شود؟", date: NOW - 1 * 864e5 },
  { id: uid(), name: "مینا اسکندری", email: "mina@yahoo.com", subject: "همکاری آموزشی", body: "سلام، مدرس مهندسی برق هستم؛ برای ارائهٔ دوره از چه مسیری همکاری کنیم؟", date: NOW - 3 * 864e5 },
];

const seedState = (): State => ({
  users: [],
  files: FILES,
  articles: ARTICLES,
  messages: seedMessages,
  editedIds: noFlags(),
  hidden: noFlags(),
});

const LS_KEY = "raderah:v2";

const load = (): State => {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const s = JSON.parse(raw) as Partial<State> & { reviews?: unknown };
      /* سازگاری با دادهٔ ذخیره‌شدهٔ نسخه‌های قبلی: آرایه‌های پرچم نبودند */
      const edited = s.editedIds ?? noFlags();
      const hidden = s.hidden ?? noFlags();
      /* هویت، دوره‌ها و نظرات دیگر در localStorage نیستند؛ فقط رکوردهای حساب‌های واقعی می‌مانند */
      const users = (Array.isArray(s.users) ? s.users : []).filter((u) => !LEGACY_DEMO_IDS.has(u.id) && typeof u.id === "string");
      if (Array.isArray(s.files) && s.files.length) {
        const fresh = seedState();
        return {
          users,
          files: mergeContent(fresh.files, s.files, edited.files, hidden.files),
          articles: mergeContent(fresh.articles, s.articles, edited.articles, hidden.articles),
          messages: Array.isArray(s.messages) ? s.messages : [],
          editedIds: { files: edited.files, articles: edited.articles },
          hidden: { files: hidden.files, articles: hidden.articles },
        } as State;
      }
    }
  } catch {
    /* داده خراب — بذر دوباره */
  }
  return seedState();
};

/* ================= توست ================= */
export interface Toast { id: string; msg: string; kind: "ok" | "err" | "info" }

/* ================= مشتق‌سازی کاربر از هویت واقعی ================= */
export const deriveUser = (principal: PrincipalDto | null, record: User | undefined, enrolled: string[] = record?.enrolled ?? []): User | null => {
  if (!principal) return null;
  const base: User = record ?? { id: principal.id, name: principal.fullName, email: principal.email ?? "", phone: principal.phone, role: isStaff(principal) ? "admin" : "user", balance: 0, enrolled: [], history: [], joined: Date.now() };
  return {
    ...base,
    id: principal.id,
    name: principal.fullName,
    email: principal.email ?? "",
    phone: principal.phone,
    role: isStaff(principal) ? "admin" : "user",
    blocked: principal.status === "SUSPENDED",
    enrolled,
  };
};

/* ================= کانتکست ================= */
interface Ctx {
  state: State;
  /* کاتالوگ زنده از سرور */
  majors: Major[];
  courses: SpecialCourse[];
  catalogStatus: CatalogStatus;
  catalogError: string | null;
  refreshCatalog: () => Promise<CatalogStatus>;
  getMajor: (id: string | undefined) => Major | undefined;
  getCat: (major: Major | undefined, catId: string | undefined) => Cat | undefined;
  coursesOfMajor: (majorId: string) => SpecialCourse[];
  coursesOfCat: (majorId: string, catId: string) => SpecialCourse[];
  totalCats: () => number;
  user: User | null;
  /* تا بارگذاری نشست اولیه تمام نشود، صفحات محافظت‌شده تصمیم نمی‌گیرند */
  ready: boolean;
  toasts: Toast[];
  toast: (msg: string, kind?: Toast["kind"]) => void;
  logout: () => void;
  setProfile: (name: string, email: string) => Promise<void>;
  /* ثبت‌نام و پیشرفت */
  myEnrollments: EnrollmentDto[];
  myEnrollmentsStatus: "idle" | "loading" | "ready";
  refreshEnrollments: () => Promise<void>;
  enroll: (courseId: string) => Promise<string | null>;
  cancelEnrollment: (courseId: string) => Promise<string | null>;
  /* نظرات */
  myReviews: ReviewDto[];
  refreshReviews: () => Promise<void>;
  addReview: (courseId: string, rating: number, comment: string) => Promise<string | null>;
  /** حذف نظر خود کاربر دربارهٔ یک دوره (نشانیِ سرور با شناسهٔ دوره کار می‌کند) */
  delReview: (courseId: string) => Promise<string | null>;
  /** کارمند: تأیید یا رد نظر با دلیل */
  moderateReview: (id: string, status: "APPROVED" | "REJECTED", reason?: string) => Promise<string | null>;
  addFunds: (amount: number) => void; /* کیف پول محلی تا فاز ۵ */
  /* فایل‌ها و مقالات: محلی تا فاز ۴ */
  saveFile: (f: EduFile) => void;
  delFile: (id: string) => void;
  saveArticle: (a: Article) => void;
  delArticle: (id: string) => void;
  sendMsg: (m: Omit<ContactMsg, "id" | "date">) => void;
  resetDemo: () => void;
}

const StoreCtx = createContext<Ctx | null>(null);

const errText = (e: unknown, fallback = "درخواست انجام نشد؛ دوباره تلاش کن.") => {
  const err = e as ApiError;
  return Object.values(err?.fieldErrors ?? {})[0] ?? err?.message ?? fallback;
};

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>(load);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const auth = useAuth();
  const catalog = useCatalog();
  const principal = auth.status === "authenticated" ? auth.user : null;
  const [myEnrollments, setMyEnrollments] = useState<EnrollmentDto[]>([]);
  const [myEnrollmentsStatus, setMyEnrollmentsStatus] = useState<"idle" | "loading" | "ready">("idle");
  const [myReviews, setMyReviews] = useState<ReviewDto[]>([]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(state));
    } catch { /* حافظه پر */ }
  }, [state]);

  /* با هر تغییر هویت: رکورد محلی حساب واقعی ساخته/همگام می‌شود (نام و ایمیل از سرور) */
  useEffect(() => {
    if (!principal) return;
    setState((s) => {
      const existing = s.users.find((u) => u.id === principal.id);
      if (existing && existing.name === principal.fullName && existing.email === (principal.email ?? "") && existing.phone === principal.phone && existing.role === (isStaff(principal) ? "admin" : "user")) return s;
      return { ...s, users: [deriveUser(principal, existing)!, ...s.users.filter((u) => u.id !== principal.id)] };
    });
  }, [principal]);

  const refreshEnrollments = async () => {
    if (!principal) { setMyEnrollments([]); return; }
    setMyEnrollmentsStatus("loading");
    try {
      setMyEnrollments(await api<EnrollmentDto[]>("me/enrollments"));
    } catch { /* offline → keep last */ }
    setMyEnrollmentsStatus("ready");
  };

  const refreshReviews = async () => {
    if (!principal) { setMyReviews([]); return; }
    try { setMyReviews(await api<ReviewDto[]>("me/reviews")); } catch { /* offline */ }
  };

  /* با ورود/خروج حساب، ثبت‌نام‌ها و نظرات از سرور خوانده می‌شوند */
  useEffect(() => {
    void refreshEnrollments();
    void refreshReviews();
  }, [principal?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const record = useMemo(() => (principal ? state.users.find((u) => u.id === principal.id) : undefined), [state.users, principal]);
  const enrolledIds = useMemo(() => myEnrollments.filter((e) => e.status === "ACTIVE" || e.status === "COMPLETED").map((e) => e.courseId), [myEnrollments]);
  const user = useMemo(() => deriveUser(principal, record, enrolledIds), [principal, record, enrolledIds]);

  const toast = (msg: string, kind: Toast["kind"] = "ok") => {
    const id = uid();
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3800);
  };

  const patchUser = (id: string, fn: (u: User) => User) =>
    setState((s) => ({ ...s, users: s.users.map((u) => (u.id === id ? fn(u) : u)) }));

  const value: Ctx = {
    state, user, ready: auth.status !== "loading", toasts, toast,

    majors: catalog.majors,
    courses: catalog.courses,
    catalogStatus: catalog.status,
    catalogError: catalog.error,
    refreshCatalog: catalog.refresh,
    getMajor: catalog.getMajor,
    getCat: catalog.getCat,
    coursesOfMajor: catalog.coursesOfMajor,
    coursesOfCat: catalog.coursesOfCat,
    totalCats: catalog.totalCats,

    myEnrollments,
    myEnrollmentsStatus,
    refreshEnrollments,

    myReviews,
    refreshReviews,

    logout: () => {
      void auth.logout();
      toast("از حساب خارج شدی.", "info");
    },

    setProfile: async (name, email) => {
      try {
        await auth.updateProfile({ fullName: name, email: email || undefined });
        toast("پروفایل به‌روزرسانی شد.");
      } catch (e) {
        toast(errText(e, "ذخیرهٔ پروفایل ممکن نشد."), "err");
      }
    },

    enroll: async (courseId) => {
      try {
        await api<EnrollmentDto>(`courses/${courseId}/enroll`, { method: "POST", body: {} });
        await refreshEnrollments();
        return null;
      } catch (e) {
        return errText(e, "ثبت‌نام ممکن نشد.");
      }
    },

    cancelEnrollment: async (courseId) => {
      try {
        await api(`me/enrollments/${courseId}`, { method: "DELETE" });
        await refreshEnrollments();
        toast("ثبت‌نامت لغو شد.", "info");
        return null;
      } catch (e) {
        return errText(e, "لغو ثبت‌نام ممکن نشد.");
      }
    },

    addReview: async (courseId, rating, comment) => {
      try {
        await api<ReviewDto>(`courses/${courseId}/reviews`, { method: "POST", body: { rating, comment } satisfies ReviewUpsertInput });
        await refreshReviews();
        return null;
      } catch (e) {
        return errText(e, "ثبت نظر ممکن نشد.");
      }
    },

    delReview: async (courseId) => {
      try {
        await api(`me/reviews/${courseId}`, { method: "DELETE" });
        await refreshReviews();
        return null;
      } catch (e) {
        return errText(e, "حذف نظر ممکن نشد.");
      }
    },

    moderateReview: async (id, status, reason) => {
      try {
        await api<ReviewDto>(`admin/reviews/${id}`, { method: "PATCH", body: { status, reason } });
        return null;
      } catch (e) {
        return errText(e, "ثبت تصمیم ممکن نشد.");
      }
    },

    addFunds: (amount) => {
      if (!user) return;
      patchUser(user.id, (u) => ({
        ...u,
        balance: u.balance + amount,
        history: [{ id: uid(), date: Date.now(), title: "شارژ کیف پول", amount }, ...u.history],
      }));
      toast(`${money(amount)} به کیف پولت اضافه شد.`);
    },

    saveFile: (f) => {
      setState((s) => {
        const exists = s.files.some((x) => x.id === f.id);
        const files = exists ? s.files.map((x) => (x.id === f.id ? f : x)) : [f, ...s.files];
        return {
          ...s,
          files,
          editedIds: { ...s.editedIds, files: s.editedIds.files.includes(f.id) ? s.editedIds.files : [...s.editedIds.files, f.id] },
          hidden: { ...s.hidden, files: s.hidden.files.filter((id) => id !== f.id) },
        };
      });
      toast("فایل ذخیره شد.");
    },
    delFile: (id) => {
      setState((s) => ({
        ...s,
        files: s.files.filter((f) => f.id !== id),
        editedIds: { ...s.editedIds, files: s.editedIds.files.filter((x) => x !== id) },
        hidden: { ...s.hidden, files: s.hidden.files.includes(id) ? s.hidden.files : [...s.hidden.files, id] },
      }));
      toast("فایل حذف شد.", "info");
    },

    saveArticle: (a) => {
      setState((s) => {
        const exists = s.articles.some((x) => x.id === a.id);
        const articles = exists ? s.articles.map((x) => (x.id === a.id ? a : x)) : [a, ...s.articles];
        return {
          ...s,
          articles,
          editedIds: { ...s.editedIds, articles: s.editedIds.articles.includes(a.id) ? s.editedIds.articles : [...s.editedIds.articles, a.id] },
          hidden: { ...s.hidden, articles: s.hidden.articles.filter((id) => id !== a.id) },
        };
      });
      toast("مقاله ذخیره شد.");
    },
    delArticle: (id) => {
      setState((s) => ({
        ...s,
        articles: s.articles.filter((a) => a.id !== id),
        editedIds: { ...s.editedIds, articles: s.editedIds.articles.filter((x) => x !== id) },
        hidden: { ...s.hidden, articles: s.hidden.articles.includes(id) ? s.hidden.articles : [...s.hidden.articles, id] },
      }));
      toast("مقاله حذف شد.", "info");
    },

    sendMsg: (m) => {
      setState((s) => ({ ...s, messages: [{ ...m, id: uid(), date: Date.now() }, ...s.messages] }));
      toast("پیامت رسید! تیم پشتیبانی به‌زودی جواب می‌ده. 📨");
    },

    resetDemo: () => {
      localStorage.removeItem(LS_KEY);
      setState(seedState());
      toast("داده‌های دمو بازنشانی شد.", "info");
    },
  };

  return <StoreCtx.Provider value={value}>{children}</StoreCtx.Provider>;
}

/* برای آزمون‌ها: پاک‌سازی رکوردهای نمایشی قدیمی */
export const isLegacyDemoId = (id: string): boolean => LEGACY_DEMO_IDS.has(id);

export function useStore(): Ctx {
  const ctx = useContext(StoreCtx);
  if (!ctx) throw new Error("useStore خارج از StoreProvider");
  return ctx;
}
