/* ================= رَدِ راه — قراردادهای مشترک وب و API =================
   ثابت‌ها و اسکیماهایی که هم مرورگر و هم سرور از یک تعریف واحد استفاده می‌کنند. */

export const APP_NAME = "رَدِ راه";
export const API_PREFIX = "api";
export const API_VERSION = "v1";

/** ساخت مسیر نسبی نسخه‌دار API برای یک مسیر ماژول (بدون اسلش ابتدایی) */
export const apiPath = (path: string): string => `/${API_PREFIX}/${API_VERSION}/${path.replace(/^\//, "")}`;

/** کدهای خطای استاندارد API — پیام فارسی و پیام خام هر کد یک‌جا تعریف می‌شود */
export const ApiErrorCode = {
  VALIDATION_FAILED: "VALIDATION_FAILED",
  UNAUTHENTICATED: "UNAUTHENTICATED",
  CSRF_INVALID: "CSRF_INVALID",
  FORBIDDEN: "FORBIDDEN",
  MFA_REQUIRED: "MFA_REQUIRED",
  NOT_FOUND: "NOT_FOUND",
  CONFLICT: "CONFLICT",
  RATE_LIMITED: "RATE_LIMITED",
  PAYMENT_REQUIRED: "PAYMENT_REQUIRED",
  GONE: "GONE",
  UNSUPPORTED_MEDIA_TYPE: "UNSUPPORTED_MEDIA_TYPE",
  PAYLOAD_TOO_LARGE: "PAYLOAD_TOO_LARGE",
  EXTENDED: "EXTENDED_ERROR",
  INTERNAL: "INTERNAL",
  SERVICE_UNAVAILABLE: "SERVICE_UNAVAILABLE",
} as const;
export type ApiErrorCode = (typeof ApiErrorCode)[keyof typeof ApiErrorCode];

/** ساختار خطای استاندارد */
export interface ApiErrorBody {
  error: { code: ApiErrorCode | string; message: string; details?: unknown; requestId?: string };
}

/** قالب همهٔ پاسخ‌های موفق: { data, meta? } */
export interface ApiOk<T> {
  data: T;
  meta?: Record<string, unknown>;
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
