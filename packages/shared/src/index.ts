/* ================= رَدِ راه — قراردادهای مشترک وب و API =================
   ثابت‌ها و اسکیماهایی که هم مرورگر و هم سرور از یک تعریف واحد استفاده می‌کنند. */
import { z } from "zod";

export const APP_NAME = "رَدِ راه";
export const API_PREFIX = "api";
export const API_VERSION = "v1";

/** ساخت مسیر نسبی نسخه‌دار API برای یک مسیر ماژول (بدون اسلش ابتدایی) */
export const apiPath = (path: string): string => `/${API_PREFIX}/${API_VERSION}/${path.replace(/^\//, "")}`;

/** کدهای خطای استاندارد API */
export const ApiErrorCode = {
  VALIDATION_FAILED: "VALIDATION_FAILED",
  UNAUTHENTICATED: "UNAUTHENTICATED",
  CSRF_INVALID: "CSRF_INVALID",
  MFA_REQUIRED: "MFA_REQUIRED",
  MFA_ENROLLMENT_REQUIRED: "MFA_ENROLLMENT_REQUIRED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  CONFLICT: "CONFLICT",
  RATE_LIMITED: "RATE_LIMITED",
  ACCOUNT_LOCKED: "ACCOUNT_LOCKED",
  PAYMENT_REQUIRED: "PAYMENT_REQUIRED",
  GONE: "GONE",
  UNSUPPORTED_MEDIA_TYPE: "UNSUPPORTED_MEDIA_TYPE",
  PAYLOAD_TOO_LARGE: "PAYLOAD_TOO_LARGE",
  EXTENDED: "EXTENDED_ERROR",
  INTERNAL: "INTERNAL",
  SERVICE_UNAVAILABLE: "SERVICE_UNAVAILABLE",
} as const;
export type ApiErrorCode = (typeof ApiErrorCode)[keyof typeof ApiErrorCode];

export interface ApiErrorBody {
  error: { code: ApiErrorCode | string; message: string; details?: unknown; requestId?: string };
}

/** قالب همهٔ پاسخ‌های موفق: { data, meta? } */
export interface ApiOk<T> {
  data: T;
  meta?: PageMeta | Record<string, unknown>;
}

export interface PageMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}
export interface Paged<T> {
  items: T[];
  meta: PageMeta;
}

/* ================= نقش‌ها و دسترسی‌ها (RBAC) ================= */
export const ROLES = ["STUDENT", "EDITOR", "ADMIN", "SUPER_ADMIN"] as const;
export type Role = (typeof ROLES)[number];
/** staff = every non-student role */
export const isStaffRole = (role: Role | string): boolean => role !== "STUDENT";

export const PERMISSIONS = [
  "content.read", // read drafts/unpublished content in the admin panel
  "content.manage", // courses, sections, lessons, categories, instructors, articles, files
  "reviews.moderate",
  "users.read",
  "users.manage", // status + student role/profile
  "staff.manage", // staff accounts, invitations, staff roles (admins and below)
  "enrollments.manage",
  "finance.read",
  "finance.manage", // wallet adjustments, refunds
  "licenses.manage", // SpotPlayer licences
  "settings.read",
  "settings.manage", // system settings incl. provider configuration
  "audit.read",
  "notifications.manage",
  "messages.manage", // contact inbox
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  STUDENT: [],
  EDITOR: ["content.read", "content.manage", "reviews.moderate", "messages.manage"],
  ADMIN: [
    "content.read",
    "content.manage",
    "reviews.moderate",
    "users.read",
    "users.manage",
    "staff.manage",
    "enrollments.manage",
    "finance.read",
    "finance.manage",
    "licenses.manage",
    "settings.read",
    "audit.read",
    "notifications.manage",
    "messages.manage",
  ],
  SUPER_ADMIN: [...PERMISSIONS],
};

export const hasPermission = (role: Role, permission: Permission): boolean =>
  role === "SUPER_ADMIN" || ROLE_PERMISSIONS[role].includes(permission);

export const ROLE_LABELS: Record<Role, string> = {
  STUDENT: "دانش‌آموز",
  EDITOR: "ویرایشگر",
  ADMIN: "مدیر",
  SUPER_ADMIN: "مدیر ارشد",
};

/** هر نقش حداکثر چه نقشی می‌تواند بسازد/تغییر دهد (مدیر ارشد ⇄ مدیر فقط مدیر ارشد) */
export const canAssignRole = (actor: Role, target: Role): boolean => {
  if (actor === "SUPER_ADMIN") return true;
  if (actor === "ADMIN") return target === "STUDENT" || target === "EDITOR";
  return false;
};

/* ================= اعداد و شمارهٔ موبایل فارسی ================= */
const FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";

/** تبدیل همهٔ ارقام فارسی/عربی به انگلیسی */
export const toEnDigits = (value: string): string =>
  value
    .replace(/[۰-۹]/g, (d) => String(FA_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)));

/** نمایش ارقام انگلیسی با رقم‌های فارسی */
export const toFaDigits = (value: string | number): string =>
  String(value).replace(/[0-9]/g, (d) => FA_DIGITS[Number(d)]);

/**
 * نرمال‌سازی شمارهٔ موبایل ایرانی به E.164: +989xxxxxxxxx
 * می‌پذیرد: ۰۹۱۲۱۲۳۴۵۶۷، 989121234567، +989121234567، ۰۰۹۸۹۱۲…، با فاصله/خط تیره.
 * نامعتبر → null.
 */
export function normalizePhone(input: string): string | null {
  const digits = toEnDigits(input).replace(/[\s\-()]/g, "");
  const m = digits.match(/^(?:\+?98|0098|0)?(9\d{9})$/);
  return m ? `+98${m[1]}` : null;
}

/** نمایش محلی: +989121234567 → 09121234567 */
export const displayPhone = (e164: string): string => (e164.startsWith("+98") ? `0${e164.slice(3)}` : e164);

/** فرم موبایل (ورودی خام کاربر) → E.164 یا خطای اعتبارسنجی */
export const phoneField = z
  .string()
  .trim()
  .max(40)
  .transform((v, ctx) => {
    const n = normalizePhone(v);
    if (!n) {
      ctx.addIssue({ code: "custom", message: "شمارهٔ موبایل معتبر نیست (مثل ۰۹۱۲۱۲۳۴۵۶۷)." });
      return z.NEVER;
    }
    return n;
  });

/* ================= اسکیماهای احراز هویت ================= */
export const otpRequestSchema = z.object({ phone: phoneField });
export type OtpRequestInput = z.infer<typeof otpRequestSchema>;

export const otpVerifySchema = z.object({
  phone: phoneField,
  code: z
    .string()
    .trim()
    .max(12)
    .transform((v, ctx) => {
      const d = toEnDigits(v);
      if (!/^\d{6}$/.test(d)) {
        ctx.addIssue({ code: "custom", message: "کد تایید باید ۶ رقم باشد." });
        return z.NEVER;
      }
      return d;
    }),
});
export type OtpVerifyInput = z.infer<typeof otpVerifySchema>;

export const completeProfileSchema = z.object({ fullName: z.string().trim().min(3).max(60) });
export const profileUpdateSchema = z.object({
  fullName: z.string().trim().min(3).max(60).optional(),
  email: z.string().trim().toLowerCase().email().max(254).optional(),
});
export type ProfileUpdateInput = z.infer<typeof profileUpdateSchema>;

export const staffLoginSchema = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  password: z.string().min(1).max(200),
});
export const totpCodeSchema = z.object({
  ticket: z.string().min(16).max(200),
  code: z
    .string()
    .trim()
    .max(12)
    .transform((v, ctx) => {
      const d = toEnDigits(v);
      if (!/^\d{6}$/.test(d)) {
        ctx.addIssue({ code: "custom", message: "کد یک‌بارمصرف باید ۶ رقم باشد." });
        return z.NEVER;
      }
      return d;
    }),
});
export const recoveryCodeSchema = z.object({
  ticket: z.string().min(16).max(200),
  code: z.string().trim().min(4).max(64),
});
export const acceptInvitationSchema = z.object({
  token: z.string().min(16).max(200),
  password: z
    .string()
    .min(10)
    .max(200)
    .regex(/[A-Za-z]/, "رمز باید حداقل یک حرف داشته باشد")
    .regex(/\d/, "رمز باید حداقل یک رقم داشته باشد"),
  fullName: z.string().trim().min(3).max(60).optional(),
});
export const staffInvitationSchema = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  fullName: z.string().trim().min(3).max(60).optional(),
  role: z.enum(["EDITOR", "ADMIN", "SUPER_ADMIN"]),
});
export type StaffInvitationInput = z.infer<typeof staffInvitationSchema>;

export const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z
    .string()
    .min(10)
    .max(200)
    .regex(/[A-Za-z]/, "رمز باید حداقل یک حرف داشته باشد")
    .regex(/\d/, "رمز باید حداقل یک رقم داشته باشد"),
});

/** کلید نوع نشست: دانش‌آموز یا کارمند */
export type SessionKind = "STUDENT" | "STAFF";

export interface PrincipalDto {
  id: string;
  fullName: string;
  role: Role;
  status: "ACTIVE" | "SUSPENDED";
  phone: string | null; // local format 09xxxxxxxxx or null for staff
  email: string | null;
  mfaEnabled: boolean;
  sessionKind: SessionKind;
  /** the account's real creation date (the client used to fabricate "member since") */
  createdAt: string;
}

export interface SessionDto {
  id: string;
  isCurrent: boolean;
  kind: SessionKind;
  ip: string | null;
  userAgent: string | null;
  device: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
}

/* ================= مدیریت کاربران و کارمندان (Phase 1) ================= */
/** پارامترهای مشترک لیست‌ها: صفحه‌بندی و جست‌وجو */
export const pageQuerySchema = z.object({
  // page is capped: without a bound, a huge `page` made `skip` overflow Int32 and turn into an
  // opaque 500 on deep offsets of public list routes
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type PageQuery = z.infer<typeof pageQuerySchema>;

/**
 * A link that staff store and learners click (course links, lesson links, file links): absolute
 * http(s) only. `javascript:`/`data:` would execute in the site's origin when clicked.
 */
export const httpUrl = (max = 600) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((u) => /^https?:\/\/\S+$/i.test(u), "لینک باید با http یا https شروع شود");

/**
 * Roomit classroom links: absolute http(s) like every staff-stored link, and — when the deployment
 * configures ROOMIT_ALLOWED_HOSTS — restricted to those hosts (exact host or a subdomain of it).
 * Called by the API on write (staff) and on read (before a link is handed to a learner); the web
 * client only ever receives links that passed it.
 */
export const roomitHostAllowed = (url: string, allowedHostsCsv: string): boolean => {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  const allowed = allowedHostsCsv
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (!allowed.length) return /^https?:\/\//i.test(url);
  return allowed.some((h) => host === h || host.endsWith(`.${h}`));
};

export const searchSchema = pageQuerySchema.extend({
  q: z.string().trim().max(100).optional(),
  sortBy: z.string().trim().max(40).optional(),
  order: z.enum(["asc", "desc"]).optional(),
});
export type SearchQuery = z.infer<typeof searchSchema>;

/** شروع تنظیم MFA با بلیت ثبت‌نام (پس از پذیرش دعوت) */
export const mfaTicketSchema = z.object({ ticket: z.string().min(16).max(200) });
export type MfaTicketInput = z.infer<typeof mfaTicketSchema>;

export const adminUserQuerySchema = searchSchema.extend({
  role: z.enum(ROLES).optional(),
  status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
});
export type AdminUserQuery = z.infer<typeof adminUserQuerySchema>;

/** آیتم فهرست کاربران در پنل مدیریت (GET /users) */
export interface AdminUserListItemDto {
  id: string;
  fullName: string;
  role: Role;
  status: "ACTIVE" | "SUSPENDED";
  phone: string | null; // display format
  email: string | null;
  mfaEnabled: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export const adminUserUpdateSchema = z
  .object({
    status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
    role: z.enum(ROLES).optional(),
  })
  .refine((v) => v.status !== undefined || v.role !== undefined, {
    message: "حداقل یکی از فیلدها الزامی است.",
  });
export type AdminUserUpdateInput = z.infer<typeof adminUserUpdateSchema>;

export const auditQuerySchema = searchSchema.extend({
  action: z.string().trim().max(64).optional(),
  actorId: z.string().trim().min(1).max(26).optional(),
  entityType: z.string().trim().max(40).optional(),
});
export type AuditQuery = z.infer<typeof auditQuerySchema>;

/** نتیجهٔ ورود کارمند: همیشه MFA؛ اگر حساب هنوز MFA ندارد → ثبت‌نام */
export type StaffLoginResult =
  | { mfaRequired: true; ticket: string; expiresIn: number }
  | { enrollmentRequired: true; ticket: string; expiresIn: number };

export interface InvitationDto {
  id: string;
  email: string;
  fullName: string | null;
  role: Role;
  invitedById: string | null;
  createdAt: string;
  expiresAt: string;
}

export interface OtpRequestResultDto {
  sent: true;
  resendAfterSeconds: number;
  expiresInSeconds: number;
}

/* ================= محتوای آموزشی، ثبت‌نام و نظرات (Phase 2) ================= */
export type ContentStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";
export type CourseArt = "ELECTRICAL" | "PROPULSION" | "GENERIC";
export type CourseItemKind = "VIDEO" | "SESSION" | "FILE" | "QUIZ";
export type EnrollmentStatus = "ACTIVE" | "COMPLETED" | "CANCELLED";
export type EnrollmentSource = "MANUAL" | "ROOMIT" | "PAYMENT";
export type ReviewStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface CatDto {
  id: string; // "<majorId>.<slug>"
  slug: string;
  title: string;
  desc: string;
  courseCount: number;
  isActive: boolean;
}
export interface MajorDto {
  id: string;
  title: string;
  en: string;
  icon: string;
  desc: string;
  isActive: boolean;
  cats: CatDto[];
}
export interface CourseItemProgressDto {
  positionSec: number;
  maxPositionSec: number;
  completedAt: string | null;
  updatedAt: string;
}
export interface CourseItemDto {
  id: string;
  title: string;
  kind: CourseItemKind;
  sortOrder: number;
  durationSec: number;
  isPublished: boolean;
  /** SpotPlayer video id inside one of the course's SpotPlayer courses */
  spotItemId: string | null;
  externalUrl: string | null;
  progress: CourseItemProgressDto | null;
}

/* ================= SpotPlayer licences + lessons (Phase 3) ================= */
export type SpotLicenceStatus = "PENDING" | "ACTIVE" | "FAILED" | "REVOKED";
/** Admin view of a licence (the licence key is never part of it) */
export interface SpotLicenceDto {
  id: string;
  userId: string;
  userName: string;
  courseId: string;
  courseTitle: string;
  status: SpotLicenceStatus;
  remoteId: string | null;
  attempts: number;
  lastError: string | null;
  issuedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}
export interface LessonsDto {
  course: { id: string; title: string };
  enrollment: { id: string; status: EnrollmentStatus; progressPct: number };
  /** null when the course has no hosted video; the key is present only while the licence works */
  licence: { status: SpotLicenceStatus; key: string | null; courseIds: string[] } | null;
  items: Array<{
    id: string;
    title: string;
    kind: CourseItemKind;
    sortOrder: number;
    durationSec: number;
    spotItemId: string | null;
    externalUrl: string | null;
    completed: boolean;
    positionSec: number;
    maxPositionSec: number;
  }>;
}
export interface CourseDto {
  id: string;
  title: string;
  majorId: string;
  catId: string;
  hours: number;
  instructor: string;
  instructorBio: string;
  provider: string;
  certificate: string;
  platform: string;
  /**
   * Roomit classroom/registration link of the course. Empty in every public response (catalog, anonymous
   * course page); it is filled only for staff and for the signed-in learner's own ACTIVE/COMPLETED enrolments.
   */
  link: string;
  /** whether a Roomit link is stored (the public pages show «به‌زودی» until it is) — never the link itself */
  hasLink: boolean;
  art: CourseArt;
  intro: string;
  outcomes: string[];
  audience: string[];
  price: number;
  status: ContentStatus;
  publishedAt: string | null;
  /** SpotPlayer course ids this course is linked to (Phase 3); empty = no hosted video */
  spotCourseIds: string[];
  ratingAvg: number;
  ratingCount: number;
  studentCount: number;
  /** فقط برای کاربر واردشده در GET /courses/:id */
  enrollment: { status: EnrollmentStatus; progressPct: number } | null;
}
export interface RatingAgg {
  ratingAvg: number;
  ratingCount: number;
}
export interface CatalogDto {
  majors: MajorDto[];
  courses: CourseDto[];
}
/** GET /courses/:id/classroom — the enrolled learner's way into the online class (Roomit) */
export interface ClassroomDto {
  courseId: string;
  /** platform label as stored on the course (e.g. "Roomit (رومیت)") */
  platform: string;
  /** null until staff store the link → the learner sees «به‌زودی» */
  url: string | null;
}
export interface EnrollmentDto {
  id: string;
  courseId: string;
  course: CourseDto;
  status: EnrollmentStatus;
  source: EnrollmentSource;
  progressPct: number;
  enrolledAt: string;
  completedAt: string | null;
  lastActivityAt: string | null;
  items: CourseItemDto[];
}
export interface ReviewDto {
  id: string;
  courseId: string;
  courseTitle?: string;
  userName: string;
  rating: number;
  comment: string;
  status: ReviewStatus;
  rejectReason: string | null;
  createdAt: string;
}
export interface OverviewDto {
  enrollments: number;
  completed: number;
  avgProgress: number;
  reviews: number;
  pendingReviews: number;
  recent: Array<{ courseId: string; title: string; progressPct: number; lastActivityAt: string | null }>;
}

/* ---------- اسکیماهای ورودی ---------- */
export const progressUpdateSchema = z.object({
  positionSec: z.coerce
    .number()
    .int()
    .min(0)
    .max(60 * 60 * 20),
});
export const reviewUpsertSchema = z.object({
  rating: z.coerce.number().int().min(1, "امتیاز بین ۱ تا ۵ باشد").max(5, "امتیاز بین ۱ تا ۵ باشد"),
  comment: z.string().trim().min(5, "نظرت را کمی کامل‌تر بنویس (حداقل ۵ حرف).").max(1000),
});
export type ReviewUpsertInput = z.infer<typeof reviewUpsertSchema>;
export type ProgressUpdateInput = z.infer<typeof progressUpdateSchema>;
export const reviewModerateSchema = z.object({
  status: z.enum(["APPROVED", "REJECTED"]),
  reason: z.string().trim().max(200).optional(),
});
export type ReviewModerateInput = z.infer<typeof reviewModerateSchema>;
export const reviewQuerySchema = searchSchema.extend({
  status: z.enum(["PENDING", "APPROVED", "REJECTED"]).optional(),
  courseId: z.string().trim().min(1).max(60).optional(),
});
export type ReviewQuery = z.infer<typeof reviewQuerySchema>;

const slug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/,
    "نشانی باید فقط حروف کوچک انگلیسی، عدد و خط تیره باشد (حداقل ۲ حرف)",
  );
const sortField = z.coerce.number().int().min(0).max(10_000).default(0);
/* در اسکیمای ویرایش، ترتیب فقط وقتی ارسال شود تغییر می‌کند (پیش‌فرضِ sortField در PATCH اعمال نمی‌شود) */
const sortOptional = z.coerce.number().int().min(0).max(10_000).optional();
export const majorUpsertSchema = z.object({
  id: slug,
  title: z.string().trim().min(2).max(80),
  en: z.string().trim().max(80).optional(),
  icon: z.enum(["chip", "bolt", "cog", "factory", "building", "flask", "layers", "car"]).optional(),
  desc: z.string().trim().max(400).optional(),
  sortOrder: sortField,
  isActive: z.boolean().optional(),
});
export const majorUpdateSchema = majorUpsertSchema.partial().extend({ sortOrder: sortOptional });
export type MajorUpsertInput = z.infer<typeof majorUpsertSchema>;
export type MajorUpdateInput = z.infer<typeof majorUpdateSchema>;
export const categoryUpsertSchema = z.object({
  majorId: z.string().trim().min(1).max(40),
  slug,
  title: z.string().trim().min(2).max(80),
  desc: z.string().trim().max(400).optional(),
  sortOrder: sortField,
  isActive: z.boolean().optional(),
});
export const categoryUpdateSchema = categoryUpsertSchema.partial().extend({ sortOrder: sortOptional });
export type CategoryUpsertInput = z.infer<typeof categoryUpsertSchema>;
export type CategoryUpdateInput = z.infer<typeof categoryUpdateSchema>;
export const courseUpsertSchema = z.object({
  id: slug,
  majorId: z.string().trim().min(1).max(40),
  catId: z.string().trim().min(1).max(40), // slug شاخه
  title: z.string().trim().min(3).max(120),
  hours: z.coerce.number().int().min(0).max(2000).optional(),
  instructor: z.string().trim().max(80).optional(),
  instructorBio: z.string().trim().max(200).optional(),
  provider: z.string().trim().max(120).optional(),
  certificate: z.string().trim().max(200).optional(),
  platform: z.string().trim().max(120).optional(),
  link: httpUrl().optional(),
  art: z.enum(["ELECTRICAL", "PROPULSION", "GENERIC"]).optional(),
  intro: z.string().trim().max(5000).optional(),
  outcomes: z.array(z.string().trim().min(1).max(300)).max(30).optional(),
  audience: z.array(z.string().trim().min(1).max(300)).max(30).optional(),
  price: z.coerce.number().int().min(0).max(1_000_000_000).optional(),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).optional(),
  sortOrder: sortField,
  spotCourseIds: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
});
export const courseUpdateSchema = courseUpsertSchema.partial().extend({ sortOrder: sortOptional });
export type CourseUpsertInput = z.infer<typeof courseUpsertSchema>;
export type CourseUpdateInput = z.infer<typeof courseUpdateSchema>;
export const courseItemInputSchema = z
  .object({
    id: z.string().trim().min(1).max(26).optional(), // موجود = همان آیتم به‌روزرسانی می‌شود
    title: z.string().trim().min(2).max(160),
    kind: z.enum(["VIDEO", "SESSION", "FILE", "QUIZ"]).optional(),
    durationSec: z.coerce
      .number()
      .int()
      .min(0)
      .max(60 * 60 * 20)
      .optional(),
    externalUrl: httpUrl().optional(),
    /** hosted video (SpotPlayer) — only for VIDEO items */
    spotItemId: z.string().trim().min(1).max(60).optional(),
    isPublished: z.boolean().optional(),
  })
  .refine((v) => v.spotItemId === undefined || v.kind === undefined || v.kind === "VIDEO", {
    message: "فقط آیتم‌های ویدئو می‌توانند ویدئوی میزبان‌شده داشته باشند.",
  });
export const spotLicenceQuerySchema = searchSchema.extend({
  status: z.enum(["PENDING", "ACTIVE", "FAILED", "REVOKED"]).optional(),
  userId: z.string().trim().min(1).max(26).optional(),
  courseId: z.string().trim().min(1).max(60).optional(),
});
export type SpotLicenceQuery = z.infer<typeof spotLicenceQuerySchema>;
export const spotLicenceReasonSchema = z.object({ reason: z.string().trim().max(200).optional() });
export type SpotLicenceReasonInput = z.infer<typeof spotLicenceReasonSchema>;
export const courseItemsReplaceSchema = z.object({
  items: z.array(courseItemInputSchema).max(500),
});
export type CourseItemInput = z.infer<typeof courseItemInputSchema>;
export type CourseItemsReplaceInput = z.infer<typeof courseItemsReplaceSchema>;
export const courseAdminQuerySchema = searchSchema.extend({
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).optional(),
  majorId: z.string().trim().max(40).optional(),
  categoryId: z.string().trim().max(80).optional(),
});
export type CourseAdminQuery = z.infer<typeof courseAdminQuerySchema>;
/** «دوره‌های تخصصی خودرو» topic; `course` is the linked live course or null (= «به‌زودی») */
export interface AutoTopicDto {
  id: string;
  title: string;
  desc: string;
  sortOrder: number;
  isActive: boolean;
  courseId: string | null;
  /** set only when the linked course is visible (published, active parents) */
  course: { id: string; title: string; majorId: string; catId: string; hasLink: boolean } | null;
  updatedAt: string;
}
const topicSort = z.coerce.number().int().min(0).max(10_000).default(0);
export const autoTopicUpsertSchema = z.object({
  id: slug,
  title: z.string().trim().min(2).max(80),
  desc: z.string().trim().max(400).optional(),
  sortOrder: topicSort,
  isActive: z.boolean().optional(),
  /** a published course the topic opens; empty string / undefined = none («به‌زودی») */
  courseId: z.string().trim().min(1).max(60).optional(),
});
export const autoTopicUpdateSchema = autoTopicUpsertSchema
  .partial()
  .extend({
    sortOrder: z.coerce.number().int().min(0).max(10_000).optional(),
    /** null removes the linked course (the topic returns to «به‌زودی») */
    courseId: z.string().trim().min(1).max(60).nullable().optional(),
  });
export type AutoTopicUpsertInput = z.infer<typeof autoTopicUpsertSchema>;
export type AutoTopicUpdateInput = z.infer<typeof autoTopicUpdateSchema>;
export const enrollmentQuerySchema = searchSchema.extend({
  courseId: z.string().trim().min(1).max(60).optional(),
  userId: z.string().trim().min(1).max(26).optional(),
  status: z.enum(["ACTIVE", "COMPLETED", "CANCELLED"]).optional(),
});
export const manualEnrollSchema = z.object({
  userId: z.string().trim().min(1).max(26),
  courseId: z.string().trim().min(1).max(60),
});
export const enrollmentStatusSchema = z.object({
  status: z.enum(["ACTIVE", "COMPLETED", "CANCELLED"]),
});
export type EnrollmentQuery = z.infer<typeof enrollmentQuerySchema>;
export type EnrollmentStatusInput = z.infer<typeof enrollmentStatusSchema>;

/* ================= Files library & articles (Phase 4) ================= */
export type FileVisibility = "PUBLIC" | "RESTRICTED";
export interface FileDto {
  id: string;
  title: string;
  description: string;
  category: string;
  format: string;
  sizeBytes: number;
  mimeType: string;
  visibility: FileVisibility;
  courseId: string | null;
  downloadCount: number;
  /** true when the download link points to another site (the file is not stored by us) */
  external: boolean;
  createdAt: string;
}
const fileCore = {
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(600).optional(),
  category: z.string().trim().min(1).max(60),
  format: z.string().trim().min(1).max(20),
  visibility: z.enum(["PUBLIC", "RESTRICTED"]).optional(),
  courseId: z.string().trim().min(1).max(60).optional(),
};
export const fileUploadQuerySchema = z.object({
  ...fileCore,
  fileName: z.string().trim().min(1).max(255),
});
export type FileUploadQuery = z.infer<typeof fileUploadQuerySchema>;
export const fileCreateExternalSchema = z.object({
  ...fileCore,
  sizeBytes: z.coerce
    .number()
    .int()
    .min(0)
    .max(10 * 1024 ** 3)
    .optional(),
  mimeType: z.string().trim().max(120).optional(),
  externalUrl: httpUrl(),
});
export type FileCreateExternalInput = z.infer<typeof fileCreateExternalSchema>;
export const fileUpdateSchema = fileCreateExternalSchema
  .partial()
  .extend({ externalUrl: httpUrl().optional() });
export type FileUpdateInput = z.infer<typeof fileUpdateSchema>;
export const fileQuerySchema = searchSchema.extend({ category: z.string().trim().min(1).max(60).optional() });
export type FileQuery = z.infer<typeof fileQuerySchema>;

export interface ArticleDto {
  id: string;
  title: string;
  intro: string;
  body: string;
  category: string;
  kicker: string | null;
  cover: string | null;
  coverSmall: string | null;
  coverAlt: string | null;
  coverCaption: string | null;
  author: string | null;
  authorRole: string | null;
  publishedAt: string | null;
  tags: string[];
  widget: string | null;
  schematic: string | null;
  relatedId: string | null;
  sortOrder: number;
  status: ContentStatus;
  viewCount: number;
  readingMinutes: number;
  wordCount: number;
}
const articleCore = {
  title: z.string().trim().min(3).max(200),
  intro: z.string().trim().min(10).max(1000),
  body: z.string().trim().min(20).max(200_000),
  category: z.string().trim().min(1).max(60),
  kicker: z.string().trim().max(160).optional(),
  cover: z.string().trim().max(400).optional(),
  coverSmall: z.string().trim().max(400).optional(),
  coverAlt: z.string().trim().max(300).optional(),
  coverCaption: z.string().trim().max(400).optional(),
  author: z.string().trim().max(120).optional(),
  authorRole: z.string().trim().max(120).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  widget: z.enum(["voltdrop", "rpm", "torque", "heater"]).optional(),
  schematic: z.enum(["cells"]).optional(),
  relatedId: z.string().trim().min(2).max(80).optional(),
  sortOrder: z.coerce.number().int().min(0).max(10_000).optional(),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).optional(),
};
export const articleUpsertSchema = z.object({ id: slug, ...articleCore });
export type ArticleUpsertInput = z.infer<typeof articleUpsertSchema>;
export const articleUpdateSchema = articleUpsertSchema.partial();
export type ArticleUpdateInput = z.infer<typeof articleUpdateSchema>;
export const articleQuerySchema = searchSchema.extend({
  category: z.string().trim().min(1).max(60).optional(),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).optional(), // staff only
});
export type ArticleQuery = z.infer<typeof articleQuerySchema>;

/* ───────────── Phase 5: wallet, orders, payments, invoices ───────────── */

export type WalletTxnKind = "WELCOME_BONUS" | "TOPUP" | "PURCHASE" | "REFUND" | "ADJUSTMENT";
export interface WalletTransactionDto {
  id: string;
  kind: WalletTxnKind;
  /** signed: positive = credit, negative = debit */
  amountToman: number;
  balanceAfterToman: number;
  description: string;
  orderId: string | null;
  paymentId: string | null;
  createdAt: string;
}
export interface WalletDto {
  balanceToman: number;
  updatedAt: string;
  recent: WalletTransactionDto[];
}
/** what the client needs to know before starting a payment (public) */
export interface PaymentConfigDto {
  /** null = online payments are not available on this deployment */
  provider: "zarinpal" | "idpay" | null;
  sandbox: boolean;
  minTopupToman: number;
  maxTopupToman: number;
  welcomeBonusToman: number;
}

const gatewaySchema = z.enum(["zarinpal", "idpay"]);
export const topupAmountSchema = z.object({
  amountToman: z.coerce.number().int().min(1_000).max(500_000_000), // the configured min/max are enforced by the API against settings
  gateway: gatewaySchema.optional(),
});
export type TopupInput = z.infer<typeof topupAmountSchema>;

export const paymentCreateSchema = z.discriminatedUnion("purpose", [
  topupAmountSchema.extend({ purpose: z.literal("WALLET_TOPUP") }),
  z.object({
    purpose: z.literal("ORDER"),
    orderId: z.string().trim().min(1).max(26),
    gateway: gatewaySchema.optional(),
  }),
]);
export type PaymentCreateInput = z.infer<typeof paymentCreateSchema>;

export type OrderStatus = "PENDING" | "PAID" | "CANCELLED" | "REFUNDED";
export interface OrderItemDto {
  courseId: string;
  title: string;
  priceToman: number;
}
export interface OrderDto {
  id: string;
  status: OrderStatus;
  totalToman: number;
  items: OrderItemDto[];
  paidWith: string | null;
  paidAt: string | null;
  expiresAt: string;
  createdAt: string;
}
export const orderCreateSchema = z.object({
  courseIds: z.array(z.string().trim().min(1).max(60)).min(1).max(20),
});
export type OrderCreateInput = z.infer<typeof orderCreateSchema>;

export type PaymentPurpose = "WALLET_TOPUP" | "ORDER";
export type PaymentStatus = "PENDING" | "PAID" | "FAILED";
export interface PaymentDto {
  id: string;
  purpose: PaymentPurpose;
  orderId: string | null;
  amountToman: number;
  gateway: "ZARINPAL" | "IDPAY";
  status: PaymentStatus;
  /** the gateway's reference after verification (ref_id / track_id) */
  reference: string | null;
  description: string;
  failureReason: string | null;
  initiatedAt: string;
  paidAt: string | null;
}
export interface PaymentInitiatedDto {
  payment: PaymentDto;
  /** where the learner continues the payment — only present after the gateway accepted the request */
  payUrl: string | null;
}

export type InvoiceKind = "PURCHASE" | "TOPUP";
export interface InvoiceDto {
  id: string;
  no: number;
  userId: string;
  kind: InvoiceKind;
  amountToman: number;
  orderId: string | null;
  paymentId: string | null;
  buyerName: string;
  buyerPhone: string | null;
  items: OrderItemDto[] | null;
  issuedAt: string;
}

/** staff: manual credit (positive) or debit (negative) */
export const walletAdjustSchema = z.object({
  deltaToman: z
    .number()
    .int()
    .refine((n) => n !== 0 && Math.abs(n) <= 1_000_000_000, "مبلغ باید غیرصفر باشد"),
  reason: z.string().trim().min(3).max(200),
});
export type WalletAdjustInput = z.infer<typeof walletAdjustSchema>;

export const orderRefundSchema = z.object({
  /** WALLET = the total returns to the learner's wallet · MANUAL = refunded outside the system (recorded only) */
  method: z.enum(["WALLET", "MANUAL"]),
  note: z.string().trim().min(3).max(200),
});
export type OrderRefundInput = z.infer<typeof orderRefundSchema>;

export interface SettingItemDto {
  key: string;
  group: string;
  label: string;
  isPublic: boolean;
  value: unknown;
  kind: "string" | "number" | "boolean";
}
export const settingUpdateSchema = z.object({ key: z.string().trim().min(1).max(80), value: z.unknown() });
export type SettingUpdateInput = z.infer<typeof settingUpdateSchema>;

/** numbers for the admin overview (counts and money; no personal data) */
export interface AdminStatsDto {
  users: { total: number; active: number; suspended: number; staff: number };
  courses: { published: number; draft: number; archived: number };
  enrolments: { active: number; completed: number; cancelled: number };
  reviews: { pending: number };
  finance: {
    paidOrders: number;
    /** sum of paid order totals in toman */
    revenueToman: number;
    pendingPayments: number;
    /** sum of all wallet balances in toman (money owed to learners as credit) */
    walletBalancesToman: number;
    invoices: number;
  };
  content: { files: number; articlesPublished: number; articlesDraft: number };
  /** contact inbox (Phase 7) */
  messages: { new: number };
  /** mail delivery log: rows the provider did not confirm (still retried up to the limit) */
  mail: { failed: number };
}

export const orderQuerySchema = searchSchema.extend({
  status: z.enum(["PENDING", "PAID", "CANCELLED", "REFUNDED"]).optional(),
});
export type OrderQuery = z.infer<typeof orderQuerySchema>;
export const paymentQuerySchema = searchSchema.extend({
  status: z.enum(["PENDING", "PAID", "FAILED"]).optional(),
  gateway: z.enum(["ZARINPAL", "IDPAY"]).optional(),
});
export type PaymentQuery = z.infer<typeof paymentQuerySchema>;

/* ───────────── Phase 7: notifications, mail log, contact inbox ───────────── */

export type NotificationKind = "PAYMENT_PAID" | "ORDER_DELIVERED" | "REVIEW_DECIDED" | "REFUND" | "WELCOME_BONUS" | "ADMIN";
export interface NotificationDto {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  /** in-app route (hash) or null */
  link: string | null;
  readAt: string | null;
  createdAt: string;
}
export interface AdminNotificationDto extends NotificationDto {
  userId: string;
  userName: string;
}
export const NOTIFICATION_KINDS: NotificationKind[] = ["PAYMENT_PAID", "ORDER_DELIVERED", "REVIEW_DECIDED", "REFUND", "WELCOME_BONUS", "ADMIN"];
export const notificationListQuerySchema = searchSchema.extend({
  unreadOnly: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});
export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;
export const adminNotificationQuerySchema = searchSchema.extend({ kind: z.enum(NOTIFICATION_KINDS).optional() });
export type AdminNotificationQuery = z.infer<typeof adminNotificationQuerySchema>;

/** staff: one message to many learners at once */
export const broadcastSchema = z
  .object({
    audience: z.enum(["ALL_STUDENTS", "ENROLLED"]),
    /** required for ENROLLED */
    courseId: z.string().trim().min(1).max(60).optional(),
    title: z.string().trim().min(3).max(160),
    body: z.string().trim().min(10).max(1000),
    link: z
      .string()
      .trim()
      .max(300)
      .refine((l) => l === "" || /^\/(?![/\\])[^\s]*$/.test(l), "مسیر باید داخل سایت باشد")
      .optional(),
    /** also send an e-mail to learners who have an address */
    email: z.boolean().optional(),
  })
  .refine((v) => v.audience !== "ENROLLED" || !!v.courseId, { message: "برای پیام به شرکت‌کنندگان، دوره را انتخاب کن", path: ["courseId"] });
export type BroadcastInput = z.infer<typeof broadcastSchema>;

export type MailStatus = "PENDING" | "SENT" | "FAILED";
export interface MailLogDto {
  id: string;
  notificationId: string | null;
  userId: string;
  /** masked, never the full address */
  to: string;
  subject: string;
  status: MailStatus;
  attempts: number;
  error: string | null;
  sentAt: string | null;
  createdAt: string;
}
export const mailLogQuerySchema = searchSchema.extend({ status: z.enum(["PENDING", "SENT", "FAILED"]).optional() });
export type MailLogQuery = z.infer<typeof mailLogQuerySchema>;

export const contactCreateSchema = z
  .object({
    name: z.string().trim().min(3).max(80),
    email: z.string().trim().email().max(254).optional(),
    phone: z
      .string()
      .trim()
      .transform((p) => p.replace(/[\s\-()]/g, ""))
      .refine((p) => /^(?:\+98|0098|98|0)?9\d{9}$/.test(p), "شمارهٔ موبایل معتبر نیست")
      .optional(),
    subject: z.string().trim().min(5).max(160),
    body: z.string().trim().min(10).max(4000),
  })
  .refine((v) => !!v.email || !!v.phone, { message: "برای پاسخ، دست‌کم ایمیل یا شمارهٔ موبایل بنویس", path: ["email"] });
export type ContactCreateInput = z.infer<typeof contactCreateSchema>;
export type ContactStatus = "NEW" | "READ" | "ARCHIVED";
export interface ContactMessageDto {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  subject: string;
  body: string;
  status: ContactStatus;
  readAt: string | null;
  createdAt: string;
}
export const contactStatusSchema = z.object({ status: z.enum(["NEW", "READ", "ARCHIVED"]) });
export type ContactStatusInput = z.infer<typeof contactStatusSchema>;
export const contactQuerySchema = searchSchema.extend({ status: z.enum(["NEW", "READ", "ARCHIVED"]).optional() });
export type ContactQuery = z.infer<typeof contactQuerySchema>;
