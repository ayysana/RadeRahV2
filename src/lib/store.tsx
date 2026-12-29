import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { COURSES, type SpecialCourse } from "./courses";
import { FILES, type EduFile } from "./learn";
import { ARTICLES, type Article } from "./articles";
import { jDate, money, uid } from "./data";

/* ================= تایپ‌ها ================= */
export interface WalletTx {
  id: string;
  date: number;
  title: string;
  amount: number; /* مثبت = شارژ، منفی = خرید */
}
export interface User {
  id: string;
  name: string;
  email: string;
  pass: string;
  role: "user" | "admin";
  balance: number;
  blocked?: boolean;
  enrolled: string[]; /* courseId[] */
  history: WalletTx[];
  joined: number;
}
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
  currentId: string | null;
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
const seedUsers: User[] = [
  {
    id: "u-admin", name: "مدیر رَدِ راه", email: "admin@raderah.ir", pass: "admin123", role: "admin",
    balance: 0, enrolled: [], history: [], joined: NOW - 400 * 864e5,
  },
  {
    id: "u-demo", name: "نگار موسوی", email: "demo@raderah.ir", pass: "demo1234", role: "user",
    balance: 100_000, enrolled: [], history: [
      { id: uid(), date: NOW - 20 * 864e5, title: "شارژ کیف پول", amount: 100_000 },
      { id: uid(), date: NOW - 9 * 864e5, title: "هدیهٔ خوش‌آمدگویی", amount: 50_000 },
    ],
    joined: NOW - 60 * 864e5,
  },
  {
    id: "u-3", name: "امیرحسین تهرانی", email: "amir@sample.ir", pass: "123456", role: "user",
    balance: 50_000, enrolled: [], history: [{ id: uid(), date: NOW - 30 * 864e5, title: "هدیهٔ خوش‌آمدگویی", amount: 50_000 }],
    joined: NOW - 90 * 864e5,
  },
  {
    id: "u-4", name: "هانیه رضایی", email: "hanieh@sample.ir", pass: "123456", role: "user",
    balance: 50_000, enrolled: [], history: [{ id: uid(), date: NOW - 12 * 864e5, title: "هدیهٔ خوش‌آمدگویی", amount: 50_000 }],
    joined: NOW - 120 * 864e5,
  },
];

const seedMessages: ContactMsg[] = [
  { id: uid(), name: "رضا قاسمی", email: "reza@gmail.com", subject: "سؤال دربارهٔ دوره‌های خودرو", body: "سلام، دورهٔ سیستم پیشران خودرو روی چه ساعتی از روز برگزار می‌شود؟", date: NOW - 1 * 864e5 },
  { id: uid(), name: "مینا اسکندری", email: "mina@yahoo.com", subject: "همکاری آموزشی", body: "سلام، مدرس مهندسی برق هستم؛ برای ارائهٔ دوره از چه مسیری همکاری کنیم؟", date: NOW - 3 * 864e5 },
];

const seedState = (): State => ({
  users: seedUsers,
  currentId: null,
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
      if (Array.isArray(s.users) && s.users.length) {
        const fresh = seedState();
        return {
          ...s,
          users: s.users,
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
  toasts: Toast[];
  toast: (msg: string, kind?: Toast["kind"]) => void;
  login: (email: string, pass: string) => string | null;
  signup: (name: string, email: string, pass: string) => string | null;
  logout: () => void;
  setProfile: (name: string, email: string) => void;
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

  useEffect(() => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(state));
    } catch { /* حافظه پر */ }
  }, [state]);

  const user = useMemo(
    () => state.users.find((u) => u.id === state.currentId) ?? null,
    [state.users, state.currentId],
  );

  const toast = (msg: string, kind: Toast["kind"] = "ok") => {
    const id = uid();
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3800);
  };

  const patchUser = (id: string, fn: (u: User) => User) =>
    setState((s) => ({ ...s, users: s.users.map((u) => (u.id === id ? fn(u) : u)) }));

  const value: Ctx = {
    state, user, toasts, toast,

    login: (email, pass) => {
      const u = state.users.find((x) => x.email.toLowerCase() === email.trim().toLowerCase());
      if (!u) return "کاربری با این ایمیل پیدا نشد.";
      if (u.pass !== pass) return "رمز عبور اشتباه است.";
      if (u.blocked) return "این حساب توسط مدیریت مسدود شده است.";
      setState((s) => ({ ...s, currentId: u.id }));
      toast(`خوش آمدی، ${u.name} 👋`);
      return null;
    },

    signup: (name, email, pass) => {
      if (state.users.some((x) => x.email.toLowerCase() === email.trim().toLowerCase()))
        return "این ایمیل قبلاً ثبت شده؛ وارد شو.";
      const nu: User = {
        id: uid(), name: name.trim(), email: email.trim().toLowerCase(), pass,
        role: "user", balance: 50_000, enrolled: [], history: [], joined: Date.now(),
      };
      nu.history = [{ id: uid(), date: Date.now(), title: "هدیهٔ خوش‌آمدگویی رَدِ راه", amount: 50_000 }];
      setState((s) => ({ ...s, users: [...s.users, nu], currentId: nu.id }));
      toast("حساب ساخته شد! ۵۰ هزار تومان هدیهٔ خوش‌آمدگویی گرفتی 🎁");
      return null;
    },

    logout: () => {
      setState((s) => ({ ...s, currentId: null }));
      toast("از حساب خارج شدی.", "info");
    },

    setProfile: (name, email) => {
      if (user) patchUser(user.id, (u) => ({ ...u, name, email }));
      toast("پروفایل به‌روزرسانی شد.");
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
