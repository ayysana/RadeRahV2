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
  value.replace(/[۰-۹]/g, (d) => String(FA_DIGITS.indexOf(d))).replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)));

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
  code: z.string().trim().max(12).transform((v, ctx) => {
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
  code: z.string().trim().max(12).transform((v, ctx) => {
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
  password: z.string().min(10).max(200).regex(/[A-Za-z]/, "رمز باید حداقل یک حرف داشته باشد").regex(/\d/, "رمز باید حداقل یک رقم داشته باشد"),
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
  newPassword: z.string().min(10).max(200).regex(/[A-Za-z]/, "رمز باید حداقل یک حرف داشته باشد").regex(/\d/, "رمز باید حداقل یک رقم داشته باشد"),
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
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type PageQuery = z.infer<typeof pageQuerySchema>;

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

export const adminUserUpdateSchema = z
  .object({
    status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
    role: z.enum(ROLES).optional(),
  })
  .refine((v) => v.status !== undefined || v.role !== undefined, { message: "حداقل یکی از فیلدها الزامی است." });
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
