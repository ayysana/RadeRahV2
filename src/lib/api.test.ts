import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, api, apiPaged, apiUrl, cookieValue, csrfCookieValue, CSRF_COOKIE, HOST_CSRF_COOKIE } from "./api";

const OK = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200, headers: { "content-type": "application/json" } });
const FAIL = (status: number, error: Record<string, unknown>) => new Response(JSON.stringify({ error }), { status, headers: { "content-type": "application/json" } });

/** Resolves with the ApiError a rejected request produced. */
const rejection = (p: Promise<unknown>): Promise<ApiError> =>
  p.then(
    () => {
      throw new Error("expected the request to reject");
    },
    (e: unknown) => e as ApiError,
  );

afterEach(() => {
  vi.unstubAllGlobals();
  document.cookie = `${CSRF_COOKIE}=; max-age=0; path=/`;
});

describe("api client", () => {
  it("prefixes paths with /api/v1 and serialises query params", () => {
    expect(apiUrl("auth/me")).toBe("/api/v1/auth/me");
    expect(apiUrl("users", { page: 2, q: "سارا", empty: undefined, flag: true })).toBe("/api/v1/users?page=2&q=%D8%B3%D8%A7%D8%B1%D8%A7&flag=true");
  });

  it("unwraps { data } on success and sends same-origin credentials", async () => {
    const fetchMock = vi.fn().mockResolvedValue(OK({ user: { id: "u1" } }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await api<{ user: { id: string } }>("auth/me");
    expect(r).toEqual({ user: { id: "u1" } });
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/auth/me", expect.objectContaining({ method: "GET", credentials: "same-origin" }));
    const [, init] = fetchMock.mock.calls[0]!;
    expect((init as RequestInit).headers).not.toHaveProperty("x-csrf-token"); // safe methods: no CSRF header
  });

  it("apiPaged returns the page's items together with its pagination meta", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: [{ id: "a" }, { id: "b" }], meta: { page: 2, pageSize: 2, total: 41, totalPages: 21 } }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    expect(await apiPaged<{ id: string }>("users", { query: { page: 2, pageSize: 2 } })).toEqual({
      items: [{ id: "a" }, { id: "b" }],
      meta: { page: 2, pageSize: 2, total: 41, totalPages: 21 },
    });
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/v1/users?page=2&pageSize=2");
    // a list without meta (or a non-array payload) falls back to a single-page meta instead of throwing
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(OK(["x"])));
    expect((await apiPaged("catalog")).meta).toEqual({ page: 1, pageSize: 1, total: 1, totalPages: 1 });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(OK({ oops: true })));
    expect(await apiPaged("catalog")).toEqual({ items: [], meta: { page: 1, pageSize: 0, total: 0, totalPages: 1 } });
    // error envelopes still reject like `api`
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(FAIL(403, { code: "FORBIDDEN", message: "نه" })));
    expect(await rejection(apiPaged("admin/reviews"))).toBeInstanceOf(ApiError);
  });

  it("reads the CSRF cookie under either name (production: __Host-, development: plain)", () => {
    document.cookie = `${CSRF_COOKIE}=; max-age=0; path=/`;
    document.cookie = `${HOST_CSRF_COOKIE}=; max-age=0; path=/`;
    expect(csrfCookieValue()).toBeUndefined();
    document.cookie = `${CSRF_COOKIE}=plain-1; path=/`;
    expect(csrfCookieValue()).toBe("plain-1");
    // `__Host-` cookies exist only with Secure (production HTTPS); jsdom honours that rule,
    // so when it refuses to store one here, the plain fallback is what the client reads
    document.cookie = `${HOST_CSRF_COOKIE}=host-1; Secure; path=/`;
    expect(csrfCookieValue()).toBe(cookieValue(HOST_CSRF_COOKIE) ? "host-1" : "plain-1");
    document.cookie = `${HOST_CSRF_COOKIE}=; max-age=0; Secure; path=/`;
    expect(csrfCookieValue()).toBe("plain-1");
  });

  it("attaches the CSRF double-submit token only to state-changing requests", async () => {
    document.cookie = `${CSRF_COOKIE}=tok-123; path=/`;
    expect(cookieValue(CSRF_COOKIE)).toBe("tok-123");
    const fetchMock = vi.fn().mockResolvedValue(OK({ sent: true }));
    vi.stubGlobal("fetch", fetchMock);
    await api("auth/otp/request", { method: "POST", body: { phone: "09121234567" } });
    const [, init] = fetchMock.mock.calls[0]!;
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers["x-csrf-token"]).toBe("tok-123");
    expect(headers["Content-Type"]).toBe("application/json");
    expect((init as RequestInit).body).toBe(JSON.stringify({ phone: "09121234567" }));
  });

  it("turns every error envelope into ApiError (code, message, details, requestId) and surfaces Retry-After", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(FAIL(429, { code: "RATE_LIMITED", message: "صبر کن", details: { retryAfterSeconds: 75 }, requestId: "req-1" })));
    const err = await rejection(api("auth/otp/request", { method: "POST", body: {} }));
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ code: "RATE_LIMITED", status: 429, message: "صبر کن", requestId: "req-1" });
    expect(err.retryAfterSeconds).toBe(75);
    expect(err.fieldErrors).toEqual({ retryAfterSeconds: 75 });
  });

  it("maps non-JSON/5xx/ network failures to safe Persian messages", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<h1>502</h1>", { status: 502 })));
    const e1 = await rejection(api("auth/me"));
    expect(e1.status).toBe(502);
    expect(e1.message).toMatch(/مشکل داخلی/);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("failed to fetch")));
    const e2 = await rejection(api("auth/me"));
    expect(e2.code).toBe("SERVICE_UNAVAILABLE");
    expect(e2.message).toMatch(/ارتباط با سرور/);
  });

  it("field errors are readable per input", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(FAIL(400, { code: "VALIDATION_FAILED", message: "ورودی نامعتبر است.", details: { phone: "شماره معتبر نیست" } })));
    const err = await rejection(api("auth/otp/request", { method: "POST", body: {} }));
    expect(err.fieldErrors.phone).toBe("شماره معتبر نیست");
  });
});
