import { Injectable, NestMiddleware } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";

export const REQUEST_ID_HEADER = "x-request-id";

/** Typed view of the correlation id pino-http also relies on (req.id). */
export type RequestWithId = Request & { id?: string };

const isValidId = (v: unknown): v is string => typeof v === "string" && /^[\w-]{8,64}$/.test(v);

/** Reads the correlation id from a request (middleware-assigned or pino-http's `req.id`). */
export const getRequestId = (req: { id?: unknown; headers?: Record<string, unknown> }): string | undefined =>
  isValidId(req?.id)
    ? req.id
    : isValidId(req?.headers?.[REQUEST_ID_HEADER])
      ? (req.headers[REQUEST_ID_HEADER] as string)
      : undefined;

/**
 * Ensures every request has a correlation id (incoming X-Request-Id honored when well-formed),
 * echoed on the response. Setting `req.id` makes pino-http log the same id.
 */
@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const id = getRequestId(req) ?? randomUUID();
    (req as RequestWithId).id = id;
    res.setHeader(REQUEST_ID_HEADER, id);
    next();
  }
}

// keeps the IncomingMessage import meaningful for consumers typing raw requests
export type { IncomingMessage };
