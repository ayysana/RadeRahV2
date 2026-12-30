import { randomBytes } from "node:crypto";
import { sha256 } from "../common/crypto.js";
import {
  CSRF_COOKIE,
  HOST_CSRF_COOKIE,
  HOST_SESSION_COOKIE,
  SESSION_COOKIE,
  SESSION_TOUCH_INTERVAL_MS,
} from "./auth.constants.js";
import { Inject } from "@nestjs/common";
import type { Response } from "express";
import { AppConfigService } from "../config/index.js";
import { PrismaService } from "../prisma/index.js";
import type { Session, User } from "../generated/prisma/client.js";
import type { RequestInfo } from "./principal.js";

export interface CookieOptions {
  httpOnly: boolean;
  secure: boolean;
  sameSite: "lax" | "strict";
  path: string;
  domain?: string;
  maxAge: number; // ms
}

export interface IssuedSession {
  token: string;
  csrfToken: string;
  session: Session;
  user: User;
}

/** Finds the opaque token in the request (cookie only — no query/header tokens; either cookie name). */
export const sessionTokenFrom = (req: {
  cookies?: Record<string, string | undefined>;
}): string | undefined => req.cookies?.[HOST_SESSION_COOKIE] ?? req.cookies?.[SESSION_COOKIE];

/** The cookie names this deployment issues (production: `__Host-`, see auth.constants.ts). */
export const cookieNames = (config: { cookieHostOnly: boolean }) => ({
  session: config.cookieHostOnly ? HOST_SESSION_COOKIE : SESSION_COOKIE,
  csrf: config.cookieHostOnly ? HOST_CSRF_COOKIE : CSRF_COOKIE,
});

/**
 * Sessions: cryptographically random tokens stored as SHA-256, HttpOnly cookies, absolute + idle expiry,
 * revocation, and a per-session CSRF secret (double-submit cookie bound to the session row).
 */
export class SessionService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AppConfigService) private readonly config: AppConfigService,
  ) {}

  cookieOptions(overrides?: Partial<CookieOptions>): CookieOptions {
    return {
      httpOnly: true,
      secure: this.config.cookieSecure,
      sameSite: "lax",
      path: "/",
      domain: this.config.cookieDomain,
      maxAge: this.config.env.SESSION_TTL_HOURS * 3_600_000,
      ...overrides,
    };
  }

  /** Creates a session for a user; caller sets the cookies. */
  async create(
    user: Pick<User, "id" | "role">,
    kind: "STUDENT" | "STAFF",
    meta: RequestInfo,
  ): Promise<IssuedSession> {
    const now = new Date();
    const ttlHours =
      kind === "STAFF" ? this.config.env.STAFF_SESSION_TTL_HOURS : this.config.env.SESSION_TTL_HOURS;
    const token = randomBytes(32).toString("base64url");
    const csrfToken = randomBytes(32).toString("base64url");
    const session = await this.prisma.session.create({
      data: {
        userId: user.id,
        kind,
        tokenHash: sha256(token),
        csrfHash: sha256(csrfToken),
        ip: meta.ip?.slice(0, 64),
        userAgent: meta.userAgent?.slice(0, 300),
        lastSeenAt: now,
        expiresAt: new Date(now.getTime() + ttlHours * 3_600_000),
      },
    });
    const full = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    return { token, csrfToken, session, user: full };
  }

  /** Looks a token up; applies absolute + idle expiry and revocation; touches lastSeenAt at most every 5 min. */
  async resolve(token: string | undefined): Promise<{ session: Session; user: User } | null> {
    if (!token || token.length < 20 || token.length > 200) return null;
    const session = await this.prisma.session.findUnique({ where: { tokenHash: sha256(token) } });
    if (!session || session.revokedAt) return null;
    const now = Date.now();
    if (session.expiresAt.getTime() <= now) return null;
    const idleMs = this.config.env.SESSION_IDLE_HOURS * 3_600_000;
    if (session.lastSeenAt.getTime() + idleMs <= now) {
      await this.revoke(session.id, "idle");
      return null;
    }
    const user = await this.prisma.user.findUnique({ where: { id: session.userId } });
    if (!user) return null;
    if (now - session.lastSeenAt.getTime() > SESSION_TOUCH_INTERVAL_MS) {
      await this.prisma.session
        .update({ where: { id: session.id }, data: { lastSeenAt: new Date() } })
        .catch(() => undefined);
      session.lastSeenAt = new Date();
    }
    return { session, user };
  }

  async revoke(sessionId: string, reason: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: reason.slice(0, 40) },
    });
  }

  /** Revokes every active session of a user except `exceptSessionId` (password change, role change, suspension). */
  async revokeAllForUser(userId: string, reason: string, exceptSessionId?: string): Promise<number> {
    const r = await this.prisma.session.updateMany({
      where: { userId, revokedAt: null, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) },
      data: { revokedAt: new Date(), revokeReason: reason.slice(0, 40) },
    });
    return r.count;
  }

  /** Expired/revoked rows older than 30 days are pruned periodically (keeps the table small). */
  async pruneOld(olderThanDays = 30): Promise<number> {
    const cutoff = new Date(Date.now() - olderThanDays * 86_400_000);
    const r = await this.prisma.session.deleteMany({
      where: { OR: [{ expiresAt: { lt: cutoff } }, { revokedAt: { lt: cutoff } }] },
    });
    return r.count;
  }

  async listActive(userId: string): Promise<Session[]> {
    const now = new Date();
    return this.prisma.session.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: now } },
      orderBy: { lastSeenAt: "desc" },
    });
  }

  /** Sets session + CSRF cookies on the response. */
  setCookies(res: Response, issued: IssuedSession): void {
    const maxAge = issued.session.expiresAt.getTime() - Date.now();
    const names = cookieNames(this.config);
    res.cookie(names.session, issued.token, this.cookieOptions({ maxAge }));
    // readable by design (double-submit); its hash is bound to the session row server-side
    res.cookie(names.csrf, issued.csrfToken, this.cookieOptions({ httpOnly: false, maxAge }));
  }

  clearCookies(res: Response): void {
    // clear both naming schemes so no stale cookie of the other kind survives
    for (const name of [SESSION_COOKIE, HOST_SESSION_COOKIE])
      res.clearCookie(name, this.cookieOptions());
    for (const name of [CSRF_COOKIE, HOST_CSRF_COOKIE])
      res.clearCookie(name, this.cookieOptions({ httpOnly: false }));
  }
}
