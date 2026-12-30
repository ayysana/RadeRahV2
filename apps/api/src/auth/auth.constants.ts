/**
 * Cookie/header names shared by API and web (keep in sync with packages/shared usage).
 * Production (HTTPS, single host) uses the `__Host-` prefix: the browser then refuses any
 * `Domain` attribute, so a cookie planted by any other host or subdomain can never shadow ours.
 */
export const SESSION_COOKIE = "raderah_session";
export const CSRF_COOKIE = "raderah_csrf";
export const HOST_SESSION_COOKIE = "__Host-raderah_session";
export const HOST_CSRF_COOKIE = "__Host-raderah_csrf";
export const CSRF_HEADER = "x-csrf-token";

/**
 * Paths that are server-to-server callbacks (no browser Origin/cookies): payment webhooks, SpotPlayer.
 * The trailing slash keeps the exemption exact: `/payments/callbackX` is not exempt.
 */
export const ORIGIN_EXEMPT_PREFIXES = ["/api/v1/payments/callback/"];

/** How often `lastSeenAt` is refreshed when a session is used (sliding idle expiry). */
export const SESSION_TOUCH_INTERVAL_MS = 5 * 60_000;

/** Wrong codes allowed per MFA challenge before the ticket dies. */
export const MFA_CHALLENGE_MAX_ATTEMPTS = 5;
