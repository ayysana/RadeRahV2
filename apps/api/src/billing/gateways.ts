import { randomBytes } from "node:crypto";

/**
 * Payment gateway contract. Two real adapters (ZarinPal, IDPay) implementing the published REST
 * contracts, plus a clearly fake one for development/tests that is refused in production.
 *
 * The one rule everything here obeys: **a payment is only ever "paid" when the gateway's own
 * verify endpoint says so** — never because a browser, a callback parameter or a status field
 * claims it. `verify` is therefore the only method that can yield `PAID`.
 *
 * References (checked against the official documentation):
 *  - ZarinPal — https://www.zarinpal.com/docs/paymentGateway/ (v4: request.json / StartPay / verify.json)
 *  - IDPay    — https://idpay.ir/web-service/v1.1 (v1.1: payment, payment/verify)
 */

export type GatewayName = "zarinpal" | "idpay";

export interface GatewayRequestInput {
  amountToman: number;
  /** absolute https URL on our API: /api/v1/payments/callback/<gateway> */
  callbackUrl: string;
  description: string;
  /** our own unique reference, echoed back by the gateway on the callback */
  gatewayOrderId: string;
  /** learner's mobile in E.164, if known (helps the gateway's fraud checks; optional for both) */
  phone?: string | null;
}

export type GatewayRequestResult =
  { ok: true; authority: string; payUrl: string } | { ok: false; error: string };

export type GatewayVerdict =
  /** the gateway confirms the amount was paid and this is the first successful verification */
  | { outcome: "PAID"; reference: string }
  /** the gateway confirms it verified this transaction earlier (idempotent success) */
  | { outcome: "ALREADY_VERIFIED"; reference: string }
  /** not final yet (e.g. IDPay: waiting for the bank's confirmation) — ask again later */
  | { outcome: "PENDING"; detail: string }
  /** final: not paid / failed / cancelled / expired */
  | { outcome: "UNPAID"; detail: string }
  /** no conclusion could be reached (network, 5xx, unreadable answer) — the status stays PENDING */
  | { outcome: "ERROR"; detail: string };

export interface GatewayVerifyInput {
  amountToman: number;
  authority: string;
  gatewayOrderId: string;
}

export interface PaymentGatewayProvider {
  readonly name: GatewayName;
  request(input: GatewayRequestInput): Promise<GatewayRequestResult>;
  verify(input: GatewayVerifyInput): Promise<GatewayVerdict>;
}

/* ───────────── helpers ───────────── */

/** Short, single-line, secret-free text for logs and the `failureReason` column. */
const brief = (v: unknown, max = 160): string =>
  typeof v === "string" || typeof v === "number"
    ? String(v)
        .replace(/[\p{Cc}]+/gu, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, max)
    : "";

const isAbort = (e: unknown): boolean =>
  typeof e === "object" && e !== null && (e as { name?: unknown }).name === "AbortError";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** `+989120000001` → `09120000001` (the format both gateways expect); anything else is dropped. */
export const toIranMobile = (phone?: string | null): string | undefined => {
  const m = phone?.match(/^\+98(9\d{9})$/);
  return m ? `0${m[1]}` : undefined;
};

/** One POST with a hard timeout; credentials only ever travel in headers/body, never in errors. */
async function postJson(
  fetchImpl: typeof fetch,
  url: string,
  body: unknown,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<{ status: number; json: Record<string, unknown> | null; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json", ...headers },
        body: JSON.stringify(body),
        signal: controller.signal,
        redirect: "error",
      });
    } catch (e) {
      return { status: 0, json: null, error: isAbort(e) ? "timeout" : "network" };
    }
    const text = await res.text();
    let json: Record<string, unknown> | null = null;
    if (text.trim()) {
      try {
        const parsed: unknown = JSON.parse(text);
        if (isRecord(parsed)) json = parsed;
      } catch {
        json = null;
      }
    }
    return { status: res.status, json };
  } finally {
    clearTimeout(timer);
  }
}

/* ───────────── ZarinPal (v4 REST) ───────────── */

/** Extracts `{code, message}` from both documented answer shapes (`data.*` or `errors[]`). */
const zarinpalCode = (json: Record<string, unknown> | null): { code: number | null; message: string } => {
  const data = isRecord(json?.data) ? (json.data as Record<string, unknown>) : {};
  const errors = Array.isArray(json?.errors) ? (json.errors as unknown[]).filter(isRecord) : [];
  const code = Number(data.code ?? errors[0]?.code);
  return {
    code: Number.isFinite(code) ? code : null,
    message: brief(data.message ?? errors[0]?.message) || "",
  };
};

export class ZarinpalProvider implements PaymentGatewayProvider {
  readonly name = "zarinpal" as const;
  constructor(
    private readonly opts: { merchantId: string; baseUrl: string; timeoutMs: number },
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /** amount is in toman; `currency: IRT` makes the unit explicit */
  async request(input: GatewayRequestInput): Promise<GatewayRequestResult> {
    const mobile = toIranMobile(input.phone);
    const body: Record<string, unknown> = {
      merchant_id: this.opts.merchantId,
      amount: input.amountToman,
      currency: "IRT",
      callback_url: input.callbackUrl,
      description: input.description,
      metadata: { order_id: input.gatewayOrderId, ...(mobile ? { mobile } : {}) },
    };
    const r = await postJson(
      this.fetchImpl,
      `${this.opts.baseUrl}/pg/v4/payment/request.json`,
      body,
      {},
      this.opts.timeoutMs,
    );
    if (r.error) return { ok: false, error: r.error };
    const { code, message } = zarinpalCode(r.json);
    const authority = isRecord(r.json?.data)
      ? (r.json!.data as Record<string, unknown>).authority
      : undefined;
    if (r.status === 200 && code === 100 && typeof authority === "string" && authority) {
      return {
        ok: true,
        authority,
        payUrl: `${this.opts.baseUrl}/pg/StartPay/${encodeURIComponent(authority)}`,
      };
    }
    return { ok: false, error: message || (code !== null ? `code ${code}` : `HTTP ${r.status}`) };
  }

  async verify(input: GatewayVerifyInput): Promise<GatewayVerdict> {
    // the amount is the one WE stored — never a value taken from the callback. `currency: IRT`
    // repeats the unit the request was made in: when the request says toman, the verify amount
    // must be read as toman too (the panel default otherwise interprets it as rial → every
    // verification of a toman payment would mismatch by a factor of 10).
    const r = await postJson(
      this.fetchImpl,
      `${this.opts.baseUrl}/pg/v4/payment/verify.json`,
      { merchant_id: this.opts.merchantId, authority: input.authority, amount: input.amountToman, currency: "IRT" },
      {},
      this.opts.timeoutMs,
    );
    if (r.error) return { outcome: "ERROR", detail: r.error };
    const { code, message } = zarinpalCode(r.json);
    const data = isRecord(r.json?.data) ? (r.json!.data as Record<string, unknown>) : {};
    const refId =
      typeof data.ref_id === "string" || typeof data.ref_id === "number" ? String(data.ref_id) : "";
    // code 100 = verified (the reference is informational; its absence never undoes a verification)
    if (r.status === 200 && code === 100) return { outcome: "PAID", reference: refId || "100" };
    if (r.status === 200 && code === 101) return { outcome: "ALREADY_VERIFIED", reference: refId || "101" };
    // 5xx: the gateway is struggling — ask again later instead of declaring a failure
    if (r.status >= 500) return { outcome: "ERROR", detail: `HTTP ${r.status}` };
    const detail = message || (code !== null ? `code ${code}` : `HTTP ${r.status}`);
    return { outcome: "UNPAID", detail };
  }
}

/* ───────────── IDPay (v1.1) ───────────── */

const IDPAY_MESSAGES: Record<number, string> = {
  1: "پرداخت انجام نشده است",
  2: "پرداخت ناموفق بوده است",
  3: "خطا رخ داده است",
  4: "بلوکه شده",
  5: "برگشت به پرداخت‌کننده",
  6: "برگشت خورده سیستمی",
  7: "انصراف از پرداخت",
  8: "به درگاه منتقل شد",
  10: "در انتظار تأیید بانک",
  100: "تأیید شده",
  101: "تأیید شده (تکرار)",
  200: "به دریافت‌کننده واریز شد",
};

export class IdpayProvider implements PaymentGatewayProvider {
  readonly name = "idpay" as const;
  constructor(
    private readonly opts: { apiKey: string; baseUrl: string; sandbox: boolean; timeoutMs: number },
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private headers(): Record<string, string> {
    return this.opts.sandbox
      ? { "X-API-KEY": this.opts.apiKey, "X-SANDBOX": "1" }
      : { "X-API-KEY": this.opts.apiKey };
  }

  /** IDPay counts in RIAL (×10) — amounts 1 000 … 500 000 000 rial */
  async request(input: GatewayRequestInput): Promise<GatewayRequestResult> {
    const phone = toIranMobile(input.phone);
    const body: Record<string, unknown> = {
      order_id: input.gatewayOrderId.slice(0, 50),
      amount: input.amountToman * 10,
      callback: input.callbackUrl,
      desc: input.description.slice(0, 255),
      ...(phone ? { phone } : {}),
    };
    const r = await postJson(
      this.fetchImpl,
      `${this.opts.baseUrl}/payment`,
      body,
      this.headers(),
      this.opts.timeoutMs,
    );
    if (r.error) return { ok: false, error: r.error };
    const id = r.json?.id;
    const link = r.json?.link;
    if (
      r.status === 201 &&
      typeof id === "string" &&
      id &&
      typeof link === "string" &&
      /^https?:\/\//.test(link)
    ) {
      return { ok: true, authority: id, payUrl: link };
    }
    return { ok: false, error: idpayError(r) };
  }

  async verify(input: GatewayVerifyInput): Promise<GatewayVerdict> {
    // verify must be called within 10 minutes of the payment (IDPay refunds afterwards)
    const r = await postJson(
      this.fetchImpl,
      `${this.opts.baseUrl}/payment/verify`,
      { id: input.authority, order_id: input.gatewayOrderId },
      this.headers(),
      this.opts.timeoutMs,
    );
    if (r.error) return { outcome: "ERROR", detail: r.error };
    if (r.status >= 500) return { outcome: "ERROR", detail: `HTTP ${r.status}` };
    const status = Number(r.json?.status);
    // IDPay echoes the amount (rial): a mismatch is never accepted as paid — ask again / alert
    const reported = Number(r.json?.amount);
    if (Number.isFinite(reported) && reported !== input.amountToman * 10)
      return { outcome: "ERROR", detail: "amount mismatch" };
    const trackId = r.json?.track_id;
    const reference = typeof trackId === "string" || typeof trackId === "number" ? String(trackId) : "";
    if (r.status === 200 && (status === 100 || status === 101 || status === 200)) {
      return {
        outcome: status === 100 ? "PAID" : "ALREADY_VERIFIED",
        reference: reference || String(status),
      };
    }
    if (r.status === 200 && status === 10) return { outcome: "PENDING", detail: IDPAY_MESSAGES[10]! };
    if (r.status === 200 && status)
      return { outcome: "UNPAID", detail: IDPAY_MESSAGES[status] ?? `status ${status}` };
    // 4xx with an error body (transaction not found, wrong order id, …) is final
    if (r.status >= 400 && r.status < 500) return { outcome: "UNPAID", detail: idpayError(r) };
    return { outcome: "ERROR", detail: `HTTP ${r.status}` };
  }
}

/** `{ error_code, error_message }` (IDPay's documented error body) or the HTTP status. */
const idpayError = (r: { status: number; json: Record<string, unknown> | null }): string =>
  brief(r.json?.error_message) ||
  (r.json?.error_code !== undefined ? `error ${brief(r.json.error_code)}` : `HTTP ${r.status}`);

/* ───────────── Fake gateway (development / tests only — refused in production) ───────────── */

export type FakeOutcome = "PAID" | "UNPAID";

/**
 * Never contacts anyone. Its "payment page" is a dev-only API route that plays the bank's
 * redirect; `verify` answers from the recorded outcome, so the rest of the system (callback,
 * verification, settlement, reconciliation) runs exactly as it does with a real gateway.
 */
export class FakeGateway implements PaymentGatewayProvider {
  name: GatewayName;
  readonly outcomes = new Map<string, FakeOutcome>();
  /** makes the next verify unreachable (network failure) — for reconciliation tests */
  failNextVerify = false;
  /** makes the next request fail — for "gateway unavailable" tests */
  failNextRequest = false;
  readonly requests: GatewayRequestInput[] = [];
  private seq = 0;

  constructor(
    private readonly defaultName: GatewayName,
    /** the front-end address: the fake payment page lives in the SPA */
    private readonly webUrl: string,
  ) {
    this.name = this.defaultName;
  }

  /** what the "bank" will later report for this payment when we verify */
  setOutcome(authority: string, outcome: FakeOutcome): void {
    this.outcomes.set(authority, outcome);
  }

  /** back to the pristine state (tests) */
  reset(): void {
    this.outcomes.clear();
    this.name = this.defaultName;
    this.requests.length = 0;
    this.failNextRequest = false;
    this.failNextVerify = false;
  }

  async request(input: GatewayRequestInput): Promise<GatewayRequestResult> {
    this.requests.push(input);
    if (this.failNextRequest) {
      this.failNextRequest = false;
      return { ok: false, error: "fake gateway unavailable" };
    }
    const authority = `fake${(++this.seq).toString(36)}${randomBytes(8).toString("hex")}`;
    // the fake "payment page": a dev-only SPA screen whose buttons end in our callback route
    return {
      ok: true,
      authority,
      payUrl: `${this.webUrl}/#/pay/fake?gateway=${this.name}&authority=${authority}`,
    };
  }

  async verify(input: GatewayVerifyInput): Promise<GatewayVerdict> {
    if (this.failNextVerify) {
      this.failNextVerify = false;
      return { outcome: "ERROR", detail: "network" };
    }
    if (!this.outcomes.has(input.authority)) return { outcome: "UNPAID", detail: "پرداخت انجام نشده است" };
    return this.outcomes.get(input.authority) === "PAID"
      ? { outcome: "PAID", reference: `fake-ref-${input.authority.slice(0, 6)}` }
      : { outcome: "UNPAID", detail: "انصراف از پرداخت" };
  }
}
