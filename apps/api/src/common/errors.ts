import { ApiErrorCode, type ApiErrorCode as Code } from "@raderah/shared";

/** Maps logical codes to HTTP status — the single source of truth for status selection. */
export const CODE_STATUS: Record<string, number> = {
  [ApiErrorCode.VALIDATION_FAILED]: 400,
  [ApiErrorCode.UNAUTHENTICATED]: 401,
  [ApiErrorCode.CSRF_INVALID]: 403,
  [ApiErrorCode.MFA_REQUIRED]: 401,
  [ApiErrorCode.MFA_ENROLLMENT_REQUIRED]: 401,
  [ApiErrorCode.FORBIDDEN]: 403,
  [ApiErrorCode.NOT_FOUND]: 404,
  [ApiErrorCode.CONFLICT]: 409,
  [ApiErrorCode.RATE_LIMITED]: 429,
  [ApiErrorCode.ACCOUNT_LOCKED]: 423,
  [ApiErrorCode.PAYMENT_REQUIRED]: 402,
  [ApiErrorCode.GONE]: 410,
  [ApiErrorCode.UNSUPPORTED_MEDIA_TYPE]: 415,
  [ApiErrorCode.PAYLOAD_TOO_LARGE]: 413,
  [ApiErrorCode.SERVICE_UNAVAILABLE]: 503,
  [ApiErrorCode.INTERNAL]: 500,
};

/**
 * Domain/application error. Thrown from services and converted to the standard envelope by the
 * global exception filter (never leaks stack traces or internals).
 */
export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: Code | string, message: string, options?: { status?: number; details?: unknown }) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = options?.status ?? CODE_STATUS[code] ?? 500;
    this.details = options?.details;
  }
}
