import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { PrincipalDto } from "@raderah/shared";
import { COURSES, type SpecialCourse } from "./courses";
import { FILES, type EduFile } from "./learn";
import { ARTICLES, type Article } from "./articles";
import { jDate, money, uid } from "./data";
import { ApiError } from "./api";
import { isStaff, useAuth } from "./auth";

/* ================= تایپ‌ها ================= */
export interface WalletTx {
  id: string;
  date: number;
  title: string;
  amount: number; /* مثبت = شارژ، منفی = خرید */
}
/* رکورد محلی هر حساب (کیف پول و ثبت‌نام‌ها تا فازهای بعد در localStorage می‌مانند).
   هویت (نام/ایمیل/نقش) همیشه از سرور می‌آید و با هر بارگذاری همگام می‌شود. */
export interface User {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: "user" | "admin";
  balance: number;
  blocked?: boolean;
  enrolled: string[]; /* courseId[] */
  history: WalletTx[];
  joined: number;
}

/* مشتق‌سازی رکورد نمایشی از هویت واقعی + رکورد محلی (تابع خالص — تست‌پذیر) */
export const deriveUser = (principal: PrincipalDto | null, record: User | undefined): User | null => {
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
  };
};
export interface Review {
  id: string;
  targetId: string; /* courseId */
  userId: string;
  userName: string;
  rating: number;
  comment: string;
  date: number;
  approved: boolean;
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
  courses: SpecialCourse[];
  files: EduFile[];
  articles: Article[];
  reviews: Review[];
  messages: ContactMsg[];
  /* شناسهٔ مواردی که مدیریت ساخته یا ویرایش کرده — نسخهٔ مدیریت بر نسخهٔ مرجعِ کد مقدم است */
  editedIds: ContentFlags;
  /* شناسهٔ موارد مرجعی که مدیریت حذف کرده — حذف آن‌ها پس از بارگذاری مجدد هم پایدار می‌ماند */
  hidden: ContentFlags;
}

/* ================= ادغام دادهٔ مرجع و دادهٔ ذخیره‌شده ================= */
interface ContentFlags { courses: string[]; files: string[]; articles: string[] }
const noFlags = (): ContentFlags => ({ courses: [], files: [], articles: [] });

/* دادهٔ مرجع (کد) پایه است؛ به‌روزرسانی‌های بعدی کد — مثل افزودن لینک رومیت —
   همیشه به کاربران قدیمی هم می‌رسد. تنها استثناها:
   - مورد «ویرایش‌شده/ساخته‌شدهٔ مدیریت» نسخهٔ ذخیره‌شده را جایگزین می‌کند؛
   - مورد مرجعی که مدیریت حذف کرده (tombstone) نمایش داده نمی‌شود. */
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
  courses: COURSES,
  files: FILES,
  articles: ARTICLES,
  reviews: [],
  messages: seedMessages,
  editedIds: noFlags(),
  hidden: noFlags(),
});

const LS_KEY = "raderah:v2";

const load = (): State => {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const s = JSON.parse(raw) as Partial<State>;
      /* سازگاری با دادهٔ ذخیره‌شدهٔ نسخه‌های قبلی: آرایه‌های پرچم نبودند */
      const edited = s.editedIds ?? noFlags();
      const hidden = s.hidden ?? noFlags();
      /* هویت دیگر در localStorage نیست؛ فقط رکوردهای حساب‌های واقعی می‌مانند */
      const users = (Array.isArray(s.users) ? s.users : []).filter((u) => !LEGACY_DEMO_IDS.has(u.id) && typeof u.id === "string");
      if (Array.isArray(s.courses) && s.courses.length) {
        const fresh = seedState();
        return {
          ...s,
          users,
          courses: mergeContent(fresh.courses, s.courses, edited.courses, hidden.courses),
          files: mergeContent(fresh.files, s.files, edited.files, hidden.files),
          articles: mergeContent(fresh.articles, s.articles, edited.articles, hidden.articles),
          reviews: Array.isArray(s.reviews) ? s.reviews : [],
          messages: Array.isArray(s.messages) ? s.messages : [],
          editedIds: edited,
          hidden,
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

/* ================= کانتکست ================= */
interface Ctx {
  state: State;
  user: User | null;
  /* تا بارگذاری نشست اولیه تمام نشود، صفحات محافظت‌شده تصمیم نمی‌گیرند */
  ready: boolean;
  toasts: Toast[];
  toast: (msg: string, kind?: Toast["kind"]) => void;
  logout: () => void;
  setProfile: (name: string, email: string) => Promise<void>;
  addFunds: (amount: number) => void;
  /* ثبت‌نام در دورهٔ فعال — ثبت‌نام نهایی از طریق پلتفرم رومیت انجام می‌شود */
  enroll: (courseId: string) => boolean;
  addReview: (targetId: string, rating: number, comment: string) => void;
  delReview: (id: string) => void;
  approveReview: (id: string, on: boolean) => void;
  setBalance: (userId: string, amount: number) => void;
  toggleBlock: (userId: string) => void;
  saveCourse: (c: SpecialCourse) => void;
  delCourse: (id: string) => void;
  saveFile: (f: EduFile) => void;
  delFile: (id: string) => void;
  saveArticle: (a: Article) => void;
  delArticle: (id: string) => void;
  sendMsg: (m: Omit<ContactMsg, "id" | "date">) => void;
  resetDemo: () => void;
}

const StoreCtx = createContext<Ctx | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>(load);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const auth = useAuth();
  const principal = auth.status === "authenticated" ? auth.user : null;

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

  const record = useMemo(() => (principal ? state.users.find((u) => u.id === principal.id) : undefined), [state.users, principal]);
  const user = useMemo(() => deriveUser(principal, record), [principal, record]);

  const toast = (msg: string, kind: Toast["kind"] = "ok") => {
    const id = uid();
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3800);
  };

  const patchUser = (id: string, fn: (u: User) => User) =>
    setState((s) => ({ ...s, users: s.users.map((u) => (u.id === id ? fn(u) : u)) }));

  const value: Ctx = {
    state, user, ready: auth.status !== "loading", toasts, toast,

    logout: () => {
      void auth.logout();
      toast("از حساب خارج شدی.", "info");
    },

    setProfile: async (name, email) => {
      try {
        await auth.updateProfile({ fullName: name, email: email || undefined });
        toast("پروفایل به‌روزرسانی شد.");
      } catch (e) {
        const err = e as ApiError;
        const field = Object.values(err.fieldErrors)[0];
        toast(field ?? err.message ?? "ذخیرهٔ پروفایل ممکن نشد.", "err");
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

    enroll: (courseId) => {
      if (!user) return false;
      if (user.enrolled.includes(courseId)) return false;
      patchUser(user.id, (u) => ({ ...u, enrolled: [...u.enrolled, courseId] }));
      return true;
    },

    addReview: (targetId, rating, comment) => {
      if (!user) return;
      setState((s) => ({
        ...s,
        reviews: [
          { id: uid(), targetId, userId: user.id, userName: user.name, rating, comment, date: Date.now(), approved: false },
          ...s.reviews,
        ],
      }));
      toast("نظرت ثبت شد و پس از تأیید مدیریت نمایش داده می‌شود. 🙏");
    },

    delReview: (id) => setState((s) => ({ ...s, reviews: s.reviews.filter((r) => r.id !== id) })),
    approveReview: (id, on) =>
      setState((s) => ({ ...s, reviews: s.reviews.map((r) => (r.id === id ? { ...r, approved: on } : r)) })),

    setBalance: (userId, amount) => {
      patchUser(userId, (u) => ({
        ...u,
        balance: u.balance + amount,
        history: [{ id: uid(), date: Date.now(), title: "تنظیم موجودی توسط مدیریت", amount }, ...u.history],
      }));
      toast("موجودی کاربر به‌روزرسانی شد.");
    },

    toggleBlock: (userId) => {
      const u = state.users.find((x) => x.id === userId);
      patchUser(userId, (x) => ({ ...x, blocked: !x.blocked }));
      toast(u?.blocked ? "حساب کاربر آزاد شد." : "حساب کاربر مسدود شد.", "info");
    },

    saveCourse: (c) => {
      setState((s) => {
        const exists = s.courses.some((x) => x.id === c.id);
        const courses = exists ? s.courses.map((x) => (x.id === c.id ? c : x)) : [c, ...s.courses];
        return {
          ...s,
          courses,
          /* ویرایش مدیریت بر نسخهٔ مرجع مقدم می‌ماند */
          editedIds: {
            ...s.editedIds,
            courses: s.editedIds.courses.includes(c.id) ? s.editedIds.courses : [...s.editedIds.courses, c.id],
          },
          /* ذخیرهٔ دوبارهٔ دورهٔ حذف‌شده، آن را برمی‌گرداند */
          hidden: { ...s.hidden, courses: s.hidden.courses.filter((id) => id !== c.id) },
        };
      });
      toast("دوره ذخیره شد.");
    },
    delCourse: (id) => {
      setState((s) => ({
        ...s,
        courses: s.courses.filter((c) => c.id !== id),
        editedIds: { ...s.editedIds, courses: s.editedIds.courses.filter((x) => x !== id) },
        /* حذف با tombstone پایدار می‌ماند؛ حتی برای دوره‌های مرجع کد */
        hidden: {
          ...s.hidden,
          courses: s.hidden.courses.includes(id) ? s.hidden.courses : [...s.hidden.courses, id],
        },
      }));
      toast("دوره حذف شد.", "info");
    },

    saveFile: (f) => {
      setState((s) => {
        const exists = s.files.some((x) => x.id === f.id);
        const files = exists ? s.files.map((x) => (x.id === f.id ? f : x)) : [f, ...s.files];
        return {
          ...s,
          files,
          editedIds: {
            ...s.editedIds,
            files: s.editedIds.files.includes(f.id) ? s.editedIds.files : [...s.editedIds.files, f.id],
          },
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
        hidden: {
          ...s.hidden,
          files: s.hidden.files.includes(id) ? s.hidden.files : [...s.hidden.files, id],
        },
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
          editedIds: {
            ...s.editedIds,
            articles: s.editedIds.articles.includes(a.id) ? s.editedIds.articles : [...s.editedIds.articles, a.id],
          },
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
        hidden: {
          ...s.hidden,
          articles: s.hidden.articles.includes(id) ? s.hidden.articles : [...s.hidden.articles, id],
        },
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

/* ================= ابزارهای مشتق‌شده ================= */
export const avgRating = (reviews: Review[], targetId: string): { avg: number; count: number } => {
  const rs = reviews.filter((r) => r.targetId === targetId && r.approved);
  if (!rs.length) return { avg: 0, count: 0 };
  return { avg: rs.reduce((s, r) => s + r.rating, 0) / rs.length, count: rs.length };
};
