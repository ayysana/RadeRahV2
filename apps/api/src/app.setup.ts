import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import helmet from "helmet";
import express from "express";
import cookieParser from "cookie-parser";
import type { NextFunction, Request, Response } from "express";
import { API_PREFIX, API_VERSION, apiPath } from "@raderah/shared";
import { RequestIdMiddleware, REQUEST_ID_HEADER } from "./common/request-id.middleware.js";
import { type AppConfigService } from "./config/app-config.service.js";

/**
 * HTTP configuration shared by `main.ts` and integration tests, so tests exercise exactly the
 * production pipeline: versioned prefix, proxy trust, security headers, cookies, request ids, CORS.
 */
export function configureHttp(app: INestApplication, config: AppConfigService): void {
  app.setGlobalPrefix(API_PREFIX);
  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: API_VERSION.replace(/^v/, ""),
    prefix: "v",
  });

  app.getHttpAdapter().getInstance().set("trust proxy", config.trustProxy);
  app.use(helmet({ contentSecurityPolicy: false })); // CSP is enforced by nginx on the web origin
  app.use(cookieParser());
  app.use((req: Request, res: Response, next: NextFunction) => new RequestIdMiddleware().use(req, res, next));
  // file uploads arrive as raw bodies (metadata in the query string); everything else stays JSON-only
  app.use(
    apiPath("files/upload"),
    express.raw({ type: () => true, limit: config.env.UPLOAD_MAX_MB * 1024 * 1024 }),
  );
  app.enableCors({
    origin: config.corsOrigins,
    credentials: true,
    methods: ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: ["Content-Type", "Accept", "X-Requested-With", REQUEST_ID_HEADER, "X-CSRF-Token"],
    exposedHeaders: [REQUEST_ID_HEADER],
    maxAge: config.corsMaxAgeSeconds,
  });
}
