import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from "@nestjs/common";
import type { Request, Response } from "express";
import { ZodError } from "zod";
import { ApiErrorCode, type ApiErrorBody } from "@raderah/shared";
import { ApiError } from "./errors.js";
import { getRequestId } from "./request-id.middleware.js";

/** Prisma error codes that map to a meaningful client response; everything else is opaque (500). */
const PRISMA_STATUS: Record<string, number> = {
  P2002: HttpStatus.CONFLICT,
  P2025: HttpStatus.NOT_FOUND,
  P2003: HttpStatus.CONFLICT,
};

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger("Exception");

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();
    const requestId = getRequestId(req);

    let status = 500;
    let code: string = ApiErrorCode.INTERNAL;
    let message = "یک مشکل داخلی پیش آمد؛ کمی بعد دوباره تلاش کن.";
    let details: unknown;
    let stack: unknown;

    if (exception instanceof ApiError) {
      status = exception.status;
      code = exception.code;
      message = exception.message;
      details = exception.details;
      // throttling responses advertise the wait time in the standard header too
      const retryAfter = (details as { retryAfterSeconds?: unknown } | undefined)?.retryAfterSeconds;
      if (
        typeof retryAfter === "number" &&
        retryAfter > 0 &&
        (code === ApiErrorCode.RATE_LIMITED || code === ApiErrorCode.ACCOUNT_LOCKED)
      ) {
        res.setHeader("Retry-After", Math.ceil(retryAfter));
      }
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      const payload = typeof body === "string" ? { message: body } : body;
      const rawMessage = (payload as { message?: string | string[] }).message;
      message = Array.isArray(rawMessage) ? rawMessage[0] : (rawMessage ?? exception.message);
      code =
        status === 400
          ? ApiErrorCode.VALIDATION_FAILED
          : status === 401
            ? ApiErrorCode.UNAUTHENTICATED
            : status === 403
              ? ApiErrorCode.FORBIDDEN
              : status === 404
                ? ApiErrorCode.NOT_FOUND
                : status === 429
                  ? ApiErrorCode.RATE_LIMITED
                  : status === 413
                    ? ApiErrorCode.PAYLOAD_TOO_LARGE
                    : ApiErrorCode.EXTENDED;
      if (payload && typeof payload === "object" && "details" in payload)
        details = (payload as { details: unknown }).details;
      if (status === 429) {
        // throttler responses carry the wait time in a header; mirror it into details
        details = { retryAfterSeconds: Number(res.getHeader("Retry-After") ?? 0) };
        message = "درخواست‌ها بیش از حد مجاز است؛ کمی صبر کن و دوباره تلاش کن.";
      } else if (status === 413) {
        // body-parser's "request entity too large" (upload limit) → one clear sentence, never the raw text
        message = "حجم ارسال بیشتر از حد مجاز است.";
      }
    } else if (
      typeof exception === "object" &&
      exception &&
      "code" in exception &&
      typeof (exception as { code: unknown }).code === "string" &&
      String((exception as { code: unknown }).code).startsWith("P")
    ) {
      const prismaCode = (exception as { code: string }).code;
      status = PRISMA_STATUS[prismaCode] ?? 500;
      code =
        status === 409
          ? ApiErrorCode.CONFLICT
          : status === 404
            ? ApiErrorCode.NOT_FOUND
            : ApiErrorCode.INTERNAL;
      message =
        status === 409
          ? "این مورد قبلاً ثبت شده یا به دادهٔ دیگری وابسته است."
          : status === 404
            ? "مورد درخواستی پیدا نشد."
            : "یک مشکل داخلی هنگام کار با پایگاه داده پیش آمد.";
      stack = exception;
    } else if (exception instanceof ZodError) {
      status = 400;
      code = ApiErrorCode.VALIDATION_FAILED;
      message = "ورودی نامعتبر است.";
      details = Object.fromEntries(
        exception.issues.map((i) => [i.path.map(String).join(".") || "_", i.message]),
      );
    } else {
      stack = exception instanceof Error ? exception.stack : exception;
    }

    const body: ApiErrorBody = {
      error: { code, message, ...(details ? { details } : {}), ...(requestId ? { requestId } : {}) },
    };
    res.status(status).json(body);

    if (status >= 500) {
      this.logger.error(`${req?.method} ${req?.url?.split("?")[0]} → ${status} ${code} [${requestId}] ${message}`, stack);
    } else {
      this.logger.warn?.(`${req?.method} ${req?.url?.split("?")[0]} → ${status} ${code} [${requestId}] ${message}`);
    }
  }
}
