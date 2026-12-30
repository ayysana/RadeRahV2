/**
 * Cookie naming (Phase 8): production issues host-only `__Host-` cookies so no other host or
 * subdomain can plant a shadowing cookie; either name is read so old sessions keep working.
 */
import { describe, expect, it } from "@jest/globals";
import { ORIGIN_EXEMPT_PREFIXES } from "./auth.constants.js";
import { cookieNames, sessionTokenFrom } from "./session.service.js";

describe("cookie names", () => {
  it("production (HTTPS, one host) uses the __Host- prefix; development keeps the plain names", () => {
    expect(cookieNames({ cookieHostOnly: true })).toEqual({
      session: "__Host-raderah_session",
      csrf: "__Host-raderah_csrf",
    });
    expect(cookieNames({ cookieHostOnly: false })).toEqual({ session: "raderah_session", csrf: "raderah_csrf" });
  });

  it("the session token is read from either cookie name, __Host- first", () => {
    expect(sessionTokenFrom({ cookies: { raderah_session: "plain" } })).toBe("plain");
    expect(sessionTokenFrom({ cookies: { "__Host-raderah_session": "x" } })).toBe("x");
    expect(sessionTokenFrom({ cookies: { other: "x" } })).toBeUndefined();
    expect(
      sessionTokenFrom({ cookies: { "__Host-raderah_session": "host", raderah_session: "plain" } }),
    ).toBe("host");
    expect(sessionTokenFrom({})).toBeUndefined();
  });

  it("the Origin exemption is exact: only /api/v1/payments/callback/<gateway> is exempt", () => {
    expect(ORIGIN_EXEMPT_PREFIXES).toEqual(["/api/v1/payments/callback/"]);
    const exempt = (p: string) => ORIGIN_EXEMPT_PREFIXES.some((x) => p.startsWith(x));
    expect(exempt("/api/v1/payments/callback/zarinpal")).toBe(true);
    expect(exempt("/api/v1/payments/callback")).toBe(false); // the bare prefix is not a route
    expect(exempt("/api/v1/payments/callbackX/other")).toBe(false);
    expect(exempt("/api/v1/payments/123/check")).toBe(false);
  });
});
