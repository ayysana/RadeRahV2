import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type {
  ArticleDto,
  ArticleUpsertInput,
  AutoTopicDto,
  EnrollmentDto,
  FileCreateExternalInput,
  FileDto,
  FileUploadQuery,
  PrincipalDto,
  ReviewDto,
  ReviewUpsertInput,
} from "@raderah/shared";
import type { Cat, Major, SpecialCourse } from "./courses";
import type { EduFile } from "./learn";
import type { Article } from "./articles";
import { money, uid } from "./data";
import { ApiError, api, envelope, uploadRaw } from "./api";
import { isStaff, useAuth } from "./auth";
import { useCatalog, toSpecialCourse, type CatalogStatus } from "./catalog";
import type { OrderDto, PaymentConfigDto, PaymentInitiatedDto, WalletDto } from "@raderah/shared";
import { articleInputFor, toArticle, toEduFile } from "./library";
import { safeUrl } from "./safeUrl";

/* ================= تایپ‌ها ================= */
export interface WalletTx {
  id: string;
  date: number;
  title: string;
  amount: number; /* مثبت = شارژ، منفی = خرید */
}
/* رکورد محلی هر حساب (نام/ایمیل برای همگام‌سازی محلی). هویت، ثبت‌نام‌ها، نظرات و کیف پول
   همیشه از سرور می‌آیند؛ هیچ عدد مالی در مرورگر ذخیره نمی‌شود. */
export interface User {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: "user" | "admin";
  blocked?: boolean;
  enrolled: string[]; /* courseId[] — ثبت‌نام‌های فعّال از سرور */
  joined: number;
}
export interface LibraryFile extends EduFile {
  visibility?: "PUBLIC" | "RESTRICTED";
  courseId?: string;
}
export interface UploadBody {
  data: ArrayBuffer;
  contentType: string;
  fileName: string;
}
interface State {
  users: User[];
  /* فایل‌ها و مقالات از سرور می‌آیند (GET /files, GET /articles) */
  files: LibraryFile[];
  articles: Article[];
  /* حوزه‌های دوره‌های خودرو از سرور (GET /auto-topics)؛ online=false یعنی API در دسترس نبود و صفحه از فهرست پشتیبان استفاده می‌کند */
  autoTopics: AutoTopicDto[];
  autoTopicsOnline: boolean;
}

/* ================= بذر داده ================= */

/* حساب‌های نمایشیِ نسخه‌های پیش‌نمایش قبلی — دیگر وجود ندارند */
const LEGACY_DEMO_IDS = new Set(["u-admin", "u-demo", "u-3", "u-4"]);

const seedState = (): State => ({ users: [], files: [], articles: [], autoTopics: [], autoTopicsOnline: false });

const LS_KEY = "raderah:v2";
/* فقط کیف پول/تاریخچهٔ حساب‌های واقعیِ همین مرورگر در localStorage می‌ماند (تا فاز ۵) */
const load = (): State => {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const s = JSON.parse(raw) as Partial<State>;
      // records written by earlier builds (names, e-mails, phones) are discarded on first load
      return { ...seedState(), users: [] } as State;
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
  // the account's real creation date comes from the API now; Date.now() fabricated it before
  const joined = principal.createdAt ? Date.parse(principal.createdAt) : (record?.joined ?? Date.now());
  const base: User = record ?? { id: principal.id, name: principal.fullName, email: principal.email ?? "", phone: principal.phone, role: isStaff(principal) ? "admin" : "user", enrolled: [], joined };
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
  /* کیف پول و پرداخت (فاز ۵ — همه از سرور) */
  wallet: WalletDto | null;
  /** تنظیمات عمومی درگاه (null = هنوز بارگذاری نشده) */
  paymentConfig: PaymentConfigDto | null;
  refreshWallet: () => Promise<void>;
  /** شارژ از درگاه: موفق یعنی مرورگر به صفحهٔ درگاه فرستاده می‌شود؛ وگرنه متن خطا */
  topup: (amountToman: number) => Promise<string | null>;
  createOrder: (courseIds: string[]) => Promise<{ order: OrderDto; reused: boolean } | string>;
  payWithWallet: (orderId: string) => Promise<OrderDto | string>;
  /* اعلان‌ها (فاز ۷): شمار خوانده‌نشده‌ها برای زنگ هدر؛ فقط حساب دانش‌آموزی */
  unread: number;
  refreshUnread: () => Promise<void>;
  /* کتابخانهٔ فایل‌ها و مقالات (سرور) */
  libraryStatus: "idle" | "loading" | "ready" | "error";
  libraryError: string | null;
  refreshLibrary: () => Promise<void>;
  saveFile: (f: LibraryFile, upload?: UploadBody) => Promise<string | null>;
  delFile: (id: string) => Promise<string | null>;
  saveArticle: (a: Article, extra?: Partial<ArticleUpsertInput>) => Promise<string | null>;
  delArticle: (id: string) => Promise<string | null>;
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
  const [wallet, setWallet] = useState<WalletDto | null>(null);
  const [paymentConfig, setPaymentConfig] = useState<PaymentConfigDto | null>(null);
  const [unread, setUnread] = useState(0);

  /* ذخیرهٔ محلی: هیچ دادهٔ شخصی (نام/ایمیل/تلفن) در localStorage نمی‌ماند — هویت همیشه از /auth/me می‌آید */
  useEffect(() => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({ ...state, users: [] }));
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

  /* کتابخانه: فایل‌ها و مقالات از سرور */
  const [libraryStatus, setLibraryStatus] = useState<Ctx["libraryStatus"]>("idle");
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const refreshLibrary = async () => {
    setLibraryStatus("loading");
    try {
      const [files, articles, topics] = await Promise.all([
        api<FileDto[]>("files?page=1&pageSize=100"),
        api<ArticleDto[]>("articles?page=1&pageSize=100"),
        // the automotive topics are independent of the library: a failure here must not fail the files
        api<AutoTopicDto[]>("auto-topics").catch(() => null),
      ]);
      setState((s) => ({
        ...s,
        files: (Array.isArray(files) ? files : []).map(toEduFile),
        articles: (Array.isArray(articles) ? articles : []).map(toArticle),
        ...(topics === null ? {} : { autoTopics: Array.isArray(topics) ? topics : [], autoTopicsOnline: true }),
      }));
      setLibraryStatus("ready");
      setLibraryError(null);
    } catch (e) {
      setLibraryStatus("error");
      setLibraryError((e as ApiError).message ?? "بارگذاری فایل‌ها و مقالات ممکن نشد.");
    }
  };
  // reloaded when a staff session starts (staff see drafts too)
  useEffect(() => {
    void refreshLibrary();
  }, [principal?.id]);

  /* کیف پول: موجودی و دفتر تراکنش‌ها فقط از سرور */
  const refreshWallet = async () => {
    if (!principal || isStaff(principal)) { setWallet(null); return; }
    try {
      setWallet(await api<WalletDto>("me/wallet"));
    } catch { /* آفلاین: آخرین موجودی می‌ماند */ }
  };

  /* زنگ هدر: شمار اعلان‌های خوانده‌نشده (نمی‌تواند پنجره را ببندد) */
  const refreshUnread = async () => {
    if (!principal || isStaff(principal)) { setUnread(0); return; }
    try {
      setUnread((await api<{ unread: number }>("me/notifications/unread-count")).unread);
    } catch { /* آفلاین: آخرین شمار می‌ماند */ }
  };

  const topup = async (amountToman: number) => {
    try {
      const res = await api<PaymentInitiatedDto>("payments", { method: "POST", body: { purpose: "WALLET_TOPUP", amountToman } });
      if (!res.payUrl) return "درگاه پیوند پرداخت نداد؛ دوباره تلاش کن.";
      const payUrl = safeUrl(res.payUrl); // the same http(s) gate as every other outbound URL
      if (!payUrl) return "پیوند درگاه نامعتبر است؛ با پشتیبانی تماس بگیر.";
      window.location.assign(payUrl); // ادامهٔ پرداخت در صفحهٔ درگاه
      return null;
    } catch (e) {
      return errText(e, "اتصال به درگاه ممکن نشد.");
    }
  };

  const createOrder = async (courseIds: string[]) => {
    try {
      // the order is `data`; `reused` travels in `meta`
      const res = await envelope<OrderDto>("me/orders", { method: "POST", body: { courseIds } });
      return { order: res.data, reused: (res.meta as { reused?: unknown } | undefined)?.reused === true };
    } catch (e) {
      return errText(e, "ساخت سفارش ممکن نشد.");
    }
  };

  const payWithWallet = async (orderId: string) => {
    try {
      const order = await api<OrderDto>(`me/orders/${orderId}/pay`, { method: "POST", body: {} });
      await refreshWallet();
      await refreshEnrollments();
      return order;
    } catch (e) {
      return errText(e, "پرداخت با کیف پول ممکن نشد.");
    }
  };

  /* با ورود/خروج حساب، ثبت‌نام‌ها و نظرات از سرور خوانده می‌شوند */
  useEffect(() => {
    void refreshEnrollments();
    void refreshReviews();
    void refreshWallet();
    void refreshUnread();
    // public payment settings (which gateway, if any, is active here)
    api<PaymentConfigDto>("payments/config").then(setPaymentConfig).catch(() => setPaymentConfig(null));
  }, [principal?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const value: Ctx = {
    state,
    user,
    ready: auth.status !== "loading",
    toasts,
    toast,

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

    libraryStatus,
    libraryError,
    refreshLibrary,

    logout: () => {
      void (async () => {
        try {
          await auth.logout(); // throws when the server did NOT end the session (network/5xx)
          setState((s) => ({ ...s, users: [] })); // the previous user's record does not outlive the session
          toast("از حساب خارج شدی.", "info");
        } catch {
          toast("خروج انجام نشد؛ اینترنت را بررسی کن و دوباره تلاش کن (نشست سرور فعلاً باقی می‌ماند).", "err");
        }
      })();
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

    wallet,
    paymentConfig,
    refreshWallet,
    unread,
    refreshUnread,
    topup,
    createOrder,
    payWithWallet,
    saveFile: async (f, upload) => {
      try {
        const exists = state.files.some((x) => x.id === f.id);
        if (upload) {
          const q = new URLSearchParams({ fileName: upload.fileName, title: f.title, description: f.desc, category: f.category, format: f.format, ...(f.visibility ? { visibility: f.visibility } : {}), ...(f.courseId ? { courseId: f.courseId } : {}) }).toString();
          await uploadRaw(`files/upload?${q}`, upload.data, upload.contentType);
          toast("فایل ذخیره شد.");
        } else if (exists) {
          await api(`files/${f.id}`, { method: "PATCH", body: { title: f.title, description: f.desc, category: f.category, format: f.format, visibility: f.visibility, courseId: f.courseId } satisfies Partial<FileCreateExternalInput> });
          toast("فایل ذخیره شد.");
        } else {
          await api<FileDto>("files", { method: "POST", body: { title: f.title, description: f.desc, category: f.category, format: f.format, externalUrl: f.url, visibility: f.visibility, courseId: f.courseId } satisfies Partial<FileCreateExternalInput> });
          toast("فایل ذخیره شد.");
        }
        await refreshLibrary();
        return null;
      } catch (e) {
        return errText(e, "ذخیرهٔ فایل ممکن نشد.");
      }
    },

    delFile: async (id) => {
      try {
        await api(`files/${id}`, { method: "DELETE" });
        await refreshLibrary();
        toast("فایل حذف شد.", "info");
        return null;
      } catch (e) {
        return errText(e, "حذف فایل ممکن نشد.");
      }
    },

    saveArticle: async (a, extra) => {
      try {
        const exists = state.articles.some((x) => x.id === a.id);
        await api<ArticleDto>(`articles${exists ? `/${a.id}` : ""}`, { method: exists ? "PATCH" : "POST", body: articleInputFor(a, extra) });
        await refreshLibrary();
        toast("مقاله ذخیره شد.");
        return null;
      } catch (e) {
        return errText(e, "ذخیرهٔ مقاله ممکن نشد.");
      }
    },

    delArticle: async (id) => {
      try {
        await api(`articles/${id}`, { method: "DELETE" });
        await refreshLibrary();
        toast("مقاله حذف شد.", "info");
        return null;
      } catch (e) {
        return errText(e, "حذف مقاله ممکن نشد.");
      }
    },

    resetDemo: () => {
      localStorage.removeItem(LS_KEY);
      setState(seedState());
      void refreshLibrary();
      toast("داده‌های محلی بازنشانی شد.", "info");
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
