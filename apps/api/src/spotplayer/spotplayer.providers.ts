import { randomBytes } from "node:crypto";

/**
 * SpotPlayer licence contract. Two implementations:
 *  - `PanelSpotProvider`  — the real SpotPlayer panel API (https://spotplayer.ir/help/api), used in production.
 *  - `MockSpotProvider`   — local development and tests only (refused in production): never claims a real licence.
 * A provider only reports CREATED when the panel answered with a licence id + key.
 */

export type SpotProviderName = "mock" | "panel";

export interface SpotLicenceInput {
  /** SpotPlayer course ids the licence unlocks */
  courseIds: string[];
  /** learner's display name on the licence */
  name: string;
  /** watermark text (the learner's phone) — required by SpotPlayer */
  watermark: string;
  /** our own reference echoed back on the course support page */
  payload?: string;
}

export interface SpotRemoteLicence {
  id: string;
  key: string;
  url: string;
}

export type SpotOperationResult =
  | { provider: SpotProviderName; status: "CREATED" | "UPDATED"; remote?: SpotRemoteLicence }
  | { provider: SpotProviderName; status: "FAILED"; error: string };

/** SpotPlayer device counters (p0 "all", p1 Windows … p6 web app) — 0–99 each */
export type SpotDevices = Partial<Record<"p0" | "p1" | "p2" | "p3" | "p4" | "p5" | "p6", number>>;

export interface SpotProvider {
  readonly name: SpotProviderName;
  createLicence(input: SpotLicenceInput, devices: SpotDevices): Promise<SpotOperationResult>;
  /** edit an existing licence's device counters */
  setDevices(remoteId: string, devices: SpotDevices): Promise<SpotOperationResult>;
}

const isAbort = (e: unknown): boolean =>
  typeof e === "object" && e !== null && (e as { name?: unknown }).name === "AbortError";

/** Short, single-line, secret-free text for logs and the `lastError` column. */
const brief = (v: unknown, max = 160): string =>
  typeof v === "string"
    ? v.replace(/[\p{Cc}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max)
    : "";

export class PanelSpotProvider implements SpotProvider {
  readonly name = "panel" as const;

  constructor(
    private readonly opts: {
      apiKey: string;
      panelUrl: string;
      timeoutMs: number;
      test: boolean;
    },
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /** POST to the panel API with the documented headers (`$API`, `$LEVEL: -1`); never logs the key. */
  private async call(path: string, body: unknown): Promise<Record<string, unknown>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.opts.timeoutMs);
    try {
      let res: Response;
      try {
        res = await this.fetchImpl(`${this.opts.panelUrl}${path}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            $API: this.opts.apiKey,
            $LEVEL: "-1",
          },
          body: JSON.stringify(body),
          signal: controller.signal,
          redirect: "error",
        });
      } catch (e) {
        // DOMException is not an Error subclass in every runtime: look at the name
        if (isAbort(e)) throw new Error("timeout");
        throw new Error("network");
      }
      const text = await res.text();
      let parsed: Record<string, unknown> = {};
      if (text.trim()) {
        try {
          parsed = JSON.parse(text) as Record<string, unknown>;
        } catch {
          parsed = {};
        }
      }
      // the panel reports problems as {"ex": {"msg": "...", "status": ...}} — sometimes with HTTP 200
      const ex = brief((parsed.ex as { msg?: unknown } | undefined)?.msg);
      if (ex) throw new Error(ex);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parsed;
    } finally {
      clearTimeout(timer);
    }
  }

  async createLicence(input: SpotLicenceInput, devices: SpotDevices): Promise<SpotOperationResult> {
    try {
      const body: Record<string, unknown> = {
        course: input.courseIds,
        name: input.name,
        watermark: { texts: [{ text: input.watermark }] },
        device: devices,
      };
      if (this.opts.test) body.test = true;
      if (input.payload) body.payload = input.payload;
      const r = await this.call("/license/edit/", body);
      const id = r._id;
      const key = r.key;
      if (typeof id !== "string" || !id || typeof key !== "string" || !key) {
        return { provider: this.name, status: "FAILED", error: "unexpected response" };
      }
      return {
        provider: this.name,
        status: "CREATED",
        remote: { id, key, url: typeof r.url === "string" ? r.url : "" },
      };
    } catch (e) {
      return { provider: this.name, status: "FAILED", error: brief((e as Error).message) || "error" };
    }
  }

  async setDevices(remoteId: string, devices: SpotDevices): Promise<SpotOperationResult> {
    if (!/^[A-Za-z0-9]{8,60}$/.test(remoteId)) {
      return { provider: this.name, status: "FAILED", error: "invalid remote id" };
    }
    try {
      await this.call(`/license/edit/${encodeURIComponent(remoteId)}`, { device: devices });
      return { provider: this.name, status: "UPDATED" };
    } catch (e) {
      return { provider: this.name, status: "FAILED", error: brief((e as Error).message) || "error" };
    }
  }
}

export class MockSpotProvider implements SpotProvider {
  readonly name = "mock" as const;
  /** every call (inputs only — the panel is never contacted) */
  readonly calls: Array<{ op: "createLicence" | "setDevices"; input: unknown }> = [];
  failNext = false;
  private seq = 0;

  private fail(): SpotOperationResult {
    this.failNext = false;
    return { provider: this.name, status: "FAILED", error: "mock failure" };
  }

  async createLicence(input: SpotLicenceInput, devices: SpotDevices): Promise<SpotOperationResult> {
    this.calls.push({ op: "createLicence", input: { ...input, devices } });
    if (this.failNext) return this.fail();
    const id = `mock${Date.now().toString(36)}${(++this.seq).toString(36)}`.padEnd(24, "0");
    const key = randomBytes(32).toString("hex");
    return {
      provider: this.name,
      status: "CREATED",
      remote: { id, key, url: `/mock/${id}/${key.slice(0, 24)}/` },
    };
  }

  async setDevices(remoteId: string, devices: SpotDevices): Promise<SpotOperationResult> {
    this.calls.push({ op: "setDevices", input: { remoteId, devices } });
    if (this.failNext) return this.fail();
    return { provider: this.name, status: "UPDATED" };
  }
}
