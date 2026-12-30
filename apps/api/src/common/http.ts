import { ApiErrorCode, type ApiOk, type PageMeta, type Paged } from "@raderah/shared";
import { ApiError } from "./errors.js";

/** Success envelope helpers: handlers return these and the body is sent as-is. */
export const ok = <T>(data: T, meta?: PageMeta | Record<string, unknown>): ApiOk<T> =>
  meta ? { data, meta } : { data };

export const paged = <T>(items: T[], meta: PageMeta): Paged<T> => ({ items, meta });

export function pageMeta(total: number, page: number, pageSize: number): PageMeta {
  return { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}

export const skipTake = (page: number, pageSize: number): { skip: number; take: number } => ({
  skip: (page - 1) * pageSize,
  take: pageSize,
});

export const notFound = (what = "مورد درخواستی"): ApiError =>
  new ApiError(ApiErrorCode.NOT_FOUND, `${what} پیدا نشد.`);
export const forbidden = (message = "دسترسی به این عملیات نداری."): ApiError =>
  new ApiError(ApiErrorCode.FORBIDDEN, message);
export const unauthenticated = (message = "برای ادامه وارد حساب شو."): ApiError =>
  new ApiError(ApiErrorCode.UNAUTHENTICATED, message);
export const conflict = (message: string, details?: unknown): ApiError =>
  new ApiError(ApiErrorCode.CONFLICT, message, { details });
export const invalid = (message: string, details?: unknown): ApiError =>
  new ApiError(ApiErrorCode.VALIDATION_FAILED, message, { details });
