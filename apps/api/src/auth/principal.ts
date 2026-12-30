import { SetMetadata, createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { Permission, Role, SessionKind } from "@raderah/shared";
import type { Request } from "express";
import type { User } from "../generated/prisma/client.js";

/** Marks a route as public (no session required). Default is protected everywhere. */
export const Public = () => SetMetadata("auth:public", true);

/** Restricts a route to session kinds (STUDENT = student sessions, STAFF = staff sessions with MFA done). */
export const Kinds = (...kinds: SessionKind[]) => SetMetadata("auth:kinds", kinds);

/** Requires ANY of the listed permissions for the user's role (checked server-side). */
export const RequirePermission = (...permissions: Permission[]) =>
  SetMetadata("auth:permissions", permissions);

/** Requires one of the listed roles. */
export const Roles = (...roles: Role[]) => SetMetadata("auth:roles", roles);

export interface PrincipalUser {
  sessionId: string;
  userId: string;
  kind: SessionKind;
  role: Role;
  status: "ACTIVE" | "SUSPENDED";
  fullName: string;
  mfaEnabled: boolean;
}

/** Request as seen by controllers/services after the guards ran. */
export type RequestWithAuth = Request & {
  id?: string;
  auth?: PrincipalUser;
  /** decrypted database row of the authenticated user (only for non-public routes) */
  user?: User;
  /** raw session token (never logged, never returned) */
  sessionToken?: string;
};

/** Minimal client view used for rate limits, sessions and the audit trail. */
export interface RequestInfo {
  ip?: string;
  userAgent?: string;
  requestId?: string;
}

export const requestInfo = (req: RequestWithAuth | undefined): RequestInfo => ({
  ip: clientIp(req),
  userAgent: userAgentOf(req),
  requestId: req?.id,
});

/** Trusted client IP (req.ip honours `trust proxy`, which is only ever enabled behind nginx). */
export const clientIp = (
  req: { ip?: string; socket?: { remoteAddress?: string } } | undefined,
): string | undefined => req?.ip ?? req?.socket?.remoteAddress;

export const userAgentOf = (
  req: { headers?: Record<string, string | string[] | undefined> } | undefined,
): string | undefined => {
  const h = req?.headers?.["user-agent"];
  return (Array.isArray(h) ? h[0] : h) || undefined;
};

/** Injects the authenticated principal (throws when used on a @Public route without a session). */
export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): PrincipalUser => {
  const req = ctx.switchToHttp().getRequest<RequestWithAuth>();
  if (!req.auth) throw new Error("CurrentUser used on a route without authentication");
  return req.auth;
});

/** Like CurrentUser but undefined for anonymous callers (@Public routes that behave differently when signed in). */
export const OptionalUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): PrincipalUser | undefined =>
    ctx.switchToHttp().getRequest<RequestWithAuth>().auth,
);

/** Injects the request (auth, client info, request id). */
export const AuthRequest = createParamDecorator((_data: unknown, ctx: ExecutionContext): RequestWithAuth =>
  ctx.switchToHttp().getRequest<RequestWithAuth>(),
);
