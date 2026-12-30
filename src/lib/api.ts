/**
 * Typed client for the RadeRah REST API (same origin via the Vite proxy / nginx).
 * - every response is the standard envelope { data } | { error: { code, message, details, requestId } }
 * - state-changing requests carry the CSRF double-submit token read from its readable cookie
 * - credentials: same-origin (the session cookie is HttpOnly; JS never sees it)
 */
import { ApiErrorCode, apiPath, type ApiErrorBody, type ApiOk, type PageMeta } from "@raderah/shared";

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;
  readonly requestId?: string;

  constructor(code: string, message: string, status: number, details?: unknown, requestId?: string) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.details = details;
    this.requestId = requestId;
  }

  get retryAfterSeconds(): number | undefined {
    const v = (this.details as { retryAfterSeconds?: unknown } | undefined)?.retryAfterSeconds;
    return typeof v === "number" ? v : undefined;
  }

  /** Human message for forms; validation details are exposed separately for per-field hints. */
  get fieldErrors(): Record<string, string> {
    const d = this.details;
    return d && typeof d === "object" && !Array.isArray(d) ? (d as Record<string, string>) : {};
  }
}

export const CSRF_COOKIE = "raderah_csrf";
/** production (HTTPS, one host) issues `__Host-` cookies; the API picks the scheme, the web reads both */
export const HOST_CSRF_COOKIE = "__Host-raderah_csrf";
export const SESSION_COOKIE = "raderah_session";

export const cookieValue = (name: string): string | undefined => {
  const prefix = `${name}=`;
  const hit = document.cookie.split(";").map((c) => c.trim()).find((c) => c.startsWith(prefix));
  return hit ? decodeURIComponent(hit.slice(prefix.length)) : undefined;
};

/** the CSRF token cookie: `__Host-raderah_csrf` (production) or `raderah_csrf` (development) */
export const csrfCookieValue = (): string | undefined =>
  cookieValue(HOST_CSRF_COOKIE) ?? cookieValue(CSRF_COOKIE);

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  query?: Record<string, string | number | boolean | undefined | null>;
}

/** Builds the final URL (envelope prefix + optional query string). */
export const apiUrl = (path: string, query?: RequestOptions["query"]): string => {
  const base = apiPath(path);
  if (!query) return base;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) params.set(k, String(v));
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
};

/** Performs the request; resolves with `data`, rejects with ApiError for every non-2xx response. */
export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  return (await envelope<T>(path, options)).data;
}

/** List requests: resolves with the page's `items` and its pagination `meta`. */
export async function apiPaged<T>(
  path: string,
  options: RequestOptions = {},
): Promise<{ items: T[]; meta: PageMeta }> {
  const { data, meta } = await envelope<T[]>(path, options);
  return {
    items: Array.isArray(data) ? data : [],
    meta: (meta as PageMeta | undefined) ?? EMPTY_META(Array.isArray(data) ? data.length : 0),
  };
}

const EMPTY_META = (n: number): PageMeta => ({ page: 1, pageSize: n, total: n, totalPages: 1 });

export async function envelope<T>(path: string, options: RequestOptions = {}): Promise<ApiOk<T>> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (!SAFE_METHODS.has(method)) {
    const csrf = csrfCookieValue();
    if (csrf) headers["x-csrf-token"] = csrf;
  }
  let res: Response;
  try {
    res = await fetch(apiUrl(path, options.query), {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      credentials: "same-origin",
      signal: options.signal,
      cache: "no-store",
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ApiError(ApiErrorCode.SERVICE_UNAVAILABLE, "ارتباط با سرور برقرار نشد؛ اینترنتت را بررسی کن و دوباره تلاش کن.", 0);
  }
  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    /* non-JSON body (proxy error page) → handled as a generic error below */
  }
  if (res.ok) return (payload as ApiOk<T> | null) ?? { data: undefined as T };

  const err = (payload as ApiErrorBody | null)?.error;
  const status = res.status;
  // session expired server-side (idle timeout, revoke, suspension): tell the auth layer once, so
  // the UI drops the stale user instead of showing a logged-in shell over a dead session
  if (status === 401) {
    window.dispatchEvent(new CustomEvent("raderah:unauthorized", { detail: { path } }));
  }
  const message =
    err?.message ??
    (status === 404 ? "مورد درخواستی پیدا نشد." : status >= 500 ? "یک مشکل داخلی پیش آمد؛ کمی بعد دوباره تلاش کن." : "درخواست انجام نشد.");
  throw new ApiError(err?.code ?? (status >= 500 ? ApiErrorCode.INTERNAL : ApiErrorCode.EXTENDED), message, status, err?.details, err?.requestId);
}

/** Uploads a binary body (raw) to an API route; same envelope/error handling as `api`. */
export async function uploadRaw<T>(path: string, data: ArrayBuffer | Blob, contentType: string): Promise<T> {
  const method = "POST";
  const headers: Record<string, string> = { Accept: "application/json", "Content-Type": contentType };
  const csrf = csrfCookieValue();
  if (csrf) headers["x-csrf-token"] = csrf;
  let res: Response;
  try {
    res = await fetch(apiPath(path), { method, headers, body: data as Blob, credentials: "same-origin", cache: "no-store" });
  } catch {
    throw new ApiError(ApiErrorCode.SERVICE_UNAVAILABLE, "ارتباط با سرور برقرار نشد؛ اینترنتت را بررسی کن و دوباره تلاش کن.", 0);
  }
  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    /* non-JSON body */
  }
  if (res.ok) return (payload as ApiOk<T> | null)?.data as T;
  const err = (payload as ApiErrorBody | null)?.error;
  const status = res.status;
  const message =
    err?.message ??
    (status === 413
      ? "فایل خیلی بزرگ است."
      : status === 415
        ? "این قالب فایل پشتیبانی نمی‌شود."
        : status >= 500
          ? "یک مشکل داخلی پیش آمد؛ کمی بعد دوباره تلاش کن."
          : "درخواست انجام نشد.");
  throw new ApiError(err?.code ?? (status >= 500 ? ApiErrorCode.INTERNAL : ApiErrorCode.EXTENDED), message, status, err?.details, err?.requestId);
}

export const get = <T>(path: string, query?: RequestOptions["query"]) => api<T>(path, { query });
export const post = <T>(path: string, body?: unknown) => api<T>(path, { method: "POST", body });
export const patch = <T>(path: string, body?: unknown) => api<T>(path, { method: "PATCH", body });
export const del = <T>(path: string) => api<T>(path, { method: "DELETE" });
