import { afterEach, describe, expect, it, jest } from "@jest/globals";
import { MockSpotProvider, PanelSpotProvider, type SpotDevices, type SpotLicenceInput } from "./spotplayer.providers.js";
import { SPOT_COOKIE_NAME, SpotPlayerService } from "./spotplayer.service.js";
import type { Env } from "../config/env.js";

const INPUT: SpotLicenceInput = {
  courseIds: ["5d2ee35bcddc092a304ae5eb"],
  name: "دانش‌آموز نمونه",
  watermark: "09120000001",
  payload: "raderah:car:u1",
};
const DEVICES: SpotDevices = { p6: 1 };

const jsonResponse = (status: number, body: unknown) =>
  new Response(body === null ? "" : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

function panel(opts: Partial<{ test: boolean; panelUrl: string }> = {}) {
  const fetchMock = jest.fn<FetchCall>();
  const provider = new PanelSpotProvider(
    { apiKey: "KEY/with=special", panelUrl: opts.panelUrl ?? "https://panel.spotplayer.ir", timeoutMs: 2000, test: opts.test ?? false },
    fetchMock as unknown as typeof fetch,
  );
  return { provider, fetchMock };
}

type FetchCall = (url: string, init?: RequestInit) => Promise<Response>;

describe("PanelSpotProvider (the real SpotPlayer panel API contract)", () => {
  it("creates a licence with the documented method, path, headers and body", async () => {
    const { provider, fetchMock } = panel();
    fetchMock.mockResolvedValue(jsonResponse(200, { _id: "5e0796ae55fb7a18e83b3554", key: "a".repeat(64), url: "/5e07/x/y/" }));
    const result = await provider.createLicence(INPUT, DEVICES);
    expect(result).toEqual({
      provider: "panel",
      status: "CREATED",
      remote: { id: "5e0796ae55fb7a18e83b3554", key: "a".repeat(64), url: "/5e07/x/y/" },
    });
    const [url, init] = fetchMock.mock.calls[0]! as unknown as [string, RequestInit];
    expect(url).toBe("https://panel.spotplayer.ir/license/edit/");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("error");
    expect(init.headers).toEqual({
      "Content-Type": "application/json",
      Accept: "application/json",
      $API: "KEY/with=special",
      $LEVEL: "-1",
    });
    expect(JSON.parse(init.body as string)).toEqual({
      course: ["5d2ee35bcddc092a304ae5eb"],
      name: "دانش‌آموز نمونه",
      watermark: { texts: [{ text: "09120000001" }] },
      device: { p6: 1 },
      payload: "raderah:car:u1",
    });
  });

  it("adds the test flag only in test mode and omits an empty payload", async () => {
    const { provider, fetchMock } = panel({ test: true });
    fetchMock.mockResolvedValue(jsonResponse(200, { _id: "id", key: "k" }));
    await provider.createLicence({ ...INPUT, payload: undefined }, DEVICES);
    const body = JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string);
    expect(body.test).toBe(true);
    expect(body.payload).toBeUndefined();
    expect(body.watermark.texts).toEqual([{ text: "09120000001" }]);
  });

  it("never claims a licence when the panel did not deliver id + key", async () => {
    const { provider, fetchMock } = panel();
    fetchMock.mockResolvedValue(jsonResponse(200, { ex: { msg: "دوره پیدا نشد", status: 404 } }));
    expect(await provider.createLicence(INPUT, DEVICES)).toEqual({ provider: "panel", status: "FAILED", error: "دوره پیدا نشد" });
    fetchMock.mockResolvedValue(jsonResponse(200, { _id: "only-id" }));
    expect(await provider.createLicence(INPUT, DEVICES)).toEqual({ provider: "panel", status: "FAILED", error: "unexpected response" });
    fetchMock.mockResolvedValue(jsonResponse(200, null));
    expect(await provider.createLicence(INPUT, DEVICES)).toMatchObject({ status: "FAILED" });
    fetchMock.mockResolvedValue(jsonResponse(500, { ex: { msg: "x\n\tsecret-like" } }));
    expect(await provider.createLicence(INPUT, DEVICES)).toEqual({ provider: "panel", status: "FAILED", error: "x secret-like" });
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    expect(await provider.createLicence(INPUT, DEVICES)).toEqual({ provider: "panel", status: "FAILED", error: "network" });
  });

  it("times out instead of hanging", async () => {
    const { provider, fetchMock } = panel();
    fetchMock.mockImplementation((_url, init) =>
      new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
    );
    expect(await provider.createLicence(INPUT, DEVICES)).toEqual({ provider: "panel", status: "FAILED", error: "timeout" });
  }, 10_000);

  it("edits an existing licence's device counters on /license/edit/:id", async () => {
    const { provider, fetchMock } = panel({ panelUrl: "https://panel.example.test" });
    fetchMock.mockResolvedValue(jsonResponse(200, null));
    expect(await provider.setDevices("5e0796ae55fb7a18e83b3554", { p0: 0, p6: 0 })).toEqual({ provider: "panel", status: "UPDATED" });
    const [url, init] = fetchMock.mock.calls[0]! as unknown as [string, RequestInit];
    expect(url).toBe("https://panel.example.test/license/edit/5e0796ae55fb7a18e83b3554");
    expect(JSON.parse(init.body as string)).toEqual({ device: { p0: 0, p6: 0 } });
    expect(await provider.setDevices("../etc", DEVICES)).toMatchObject({ status: "FAILED", error: "invalid remote id" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockResolvedValue(jsonResponse(403, { ex: { msg: "denied" } }));
    expect(await provider.setDevices("5e0796ae55fb7a18e83b3554", DEVICES)).toEqual({ provider: "panel", status: "FAILED", error: "denied" });
  });
});

describe("MockSpotProvider (development/tests only)", () => {
  it("issues clearly fake licences, records its calls and can be told to fail", async () => {
    const mock = new MockSpotProvider();
    const first = await mock.createLicence(INPUT, DEVICES);
    expect(first).toMatchObject({ provider: "mock", status: "CREATED", remote: { id: expect.stringMatching(/^mock/), key: expect.stringMatching(/^[a-f0-9]{64}$/) } });
    const second = await mock.createLicence(INPUT, DEVICES);
    expect((second as { remote: { id: string } }).remote.id).not.toBe((first as { remote: { id: string } }).remote.id);
    expect(mock.calls).toHaveLength(2);
    expect(mock.calls[0]).toEqual({ op: "createLicence", input: { ...INPUT, devices: DEVICES } });
    expect(await mock.setDevices("mock-id", { p6: 0 })).toEqual({ provider: "mock", status: "UPDATED" });
    mock.failNext = true;
    expect(await mock.createLicence(INPUT, DEVICES)).toEqual({ provider: "mock", status: "FAILED", error: "mock failure" });
    expect((await mock.createLicence(INPUT, DEVICES)).status).toBe("CREATED"); // one-shot failure
  });
});

/** Minimal env subset SpotPlayerService reads (the validated type is produced by validateEnv at runtime). */
const envFor = (over: Partial<Env>): Pick<Env, "SPOTPLAYER_PROVIDER" | "SPOTPLAYER_API_KEY" | "SPOTPLAYER_PANEL_URL" | "SPOTPLAYER_APP_URL" | "SPOTPLAYER_TIMEOUT_MS" | "SPOTPLAYER_TEST_MODE" | "SPOTPLAYER_WEB_DEVICES"> => ({
  SPOTPLAYER_PROVIDER: "mock",
  SPOTPLAYER_API_KEY: "",
  SPOTPLAYER_PANEL_URL: "https://panel.spotplayer.ir",
  SPOTPLAYER_APP_URL: "https://app.spotplayer.ir",
  SPOTPLAYER_TIMEOUT_MS: 2000,
  SPOTPLAYER_TEST_MODE: false,
  SPOTPLAYER_WEB_DEVICES: 1,
  ...over,
});

describe("SpotPlayerService", () => {
  const restoreFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = restoreFetch;
    jest.restoreAllMocks();
  });

  it("picks the provider from the environment and builds web-player device counters", () => {
    const service = new SpotPlayerService({ env: envFor({ SPOTPLAYER_WEB_DEVICES: 2 }) } as never);
    expect(service.mock).toBeInstanceOf(MockSpotProvider);
    expect(service.devices).toEqual({ p6: 2 });
    expect(service.blockingDevices).toEqual({ p0: 0, p1: 0, p2: 0, p3: 0, p4: 0, p5: 0, p6: 0 });
    const real = new SpotPlayerService({ env: envFor({ SPOTPLAYER_PROVIDER: "panel", SPOTPLAYER_API_KEY: "k" }) } as never);
    expect(real.mock).toBeNull();
    expect(real.provider.name).toBe("panel");
  });

  it("syncs the web player cookie exactly as documented (HEAD + forwarded X cookie) or reports null", async () => {
    const service = new SpotPlayerService({ env: envFor({ SPOTPLAYER_PROVIDER: "panel", SPOTPLAYER_API_KEY: "k" }) } as never);
    const fetchMock = jest.fn<FetchCall>();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    fetchMock.mockResolvedValue(new Response(null, { status: 200, headers: { "set-cookie": "X=0123456789abcdef0123456789abcdef0123; Path=/; Max-Age=34560000" } }));
    await expect(service.syncCookie("abc")).resolves.toBe("0123456789abcdef0123456789abcdef0123");
    const [url, init] = fetchMock.mock.calls[0]! as unknown as [string, RequestInit];
    expect(url).toBe("https://app.spotplayer.ir/");
    expect(init.method).toBe("HEAD");
    expect(init.headers).toEqual({ Cookie: "X=abc" });
    expect(init.redirect).toBe("error");
    fetchMock.mockResolvedValue(new Response(null, { status: 500 }));
    await expect(service.syncCookie("")).resolves.toBeNull();
    fetchMock.mockRejectedValue(new TypeError("boom"));
    await expect(service.syncCookie("")).resolves.toBeNull();
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  it("the mock provider never talks to SpotPlayer", async () => {
    const service = new SpotPlayerService({ env: envFor({}) } as never);
    const fetchMock = jest.fn<FetchCall>();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await expect(service.syncCookie("abc")).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(SPOT_COOKIE_NAME).toBe("raderah_sp");
  });
});
