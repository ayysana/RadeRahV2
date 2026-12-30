/**
 * Payment gateway adapters against their published REST contracts (mocked fetch):
 * ZarinPal v4 (toman, request/StartPay/verify, code 100/101) and IDPay v1.1 (rial, X-API-KEY,
 * X-SANDBOX, status 100/101/200/10). The fake gateway is covered for what the integration tests rely on.
 */
import { describe, expect, it, jest } from "@jest/globals";
import { FakeGateway, IdpayProvider, ZarinpalProvider, toIranMobile } from "./gateways.js";
import type { GatewayVerifyInput } from "./gateways.js";

type FetchCall = (url: string, init?: RequestInit) => Promise<Response>;
const jsonResponse = (status: number, body: unknown) =>
  new Response(body === null ? "" : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
type HasCalls = { mock: { calls: unknown[][] } };
const lastCall = (fetchMock: HasCalls) => fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit];

const INPUT = {
  amountToman: 150_000,
  callbackUrl: "https://raderah.ir/api/v1/payments/callback/zarinpal",
  description: "خرید دوره",
  gatewayOrderId: "RR-ABC123",
  phone: "+989120000001",
};
const VERIFY: GatewayVerifyInput = {
  amountToman: 150_000,
  authority: "AUTH123",
  gatewayOrderId: "RR-ABC123",
};

describe("ZarinpalProvider (v4 REST)", () => {
  const make = () => {
    const fetchMock = jest.fn<FetchCall>();
    const provider = new ZarinpalProvider(
      { merchantId: "m-1", baseUrl: "https://payment.zarinpal.com", timeoutMs: 2000 },
      fetchMock as unknown as typeof fetch,
    );
    return { provider, fetchMock };
  };

  it("requests a payment in toman with an explicit currency and our order reference", async () => {
    const { provider, fetchMock } = make();
    fetchMock.mockResolvedValue(
      jsonResponse(200, { data: { code: 100, message: "success", authority: "A1", fee: 1000 }, errors: [] }),
    );
    expect(await provider.request(INPUT)).toEqual({
      ok: true,
      authority: "A1",
      payUrl: "https://payment.zarinpal.com/pg/StartPay/A1",
    });
    const [url, init] = lastCall(fetchMock);
    expect(url).toBe("https://payment.zarinpal.com/pg/v4/payment/request.json");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("error");
    expect(JSON.parse(init.body as string)).toEqual({
      merchant_id: "m-1",
      amount: 150_000, // toman, no conversion
      currency: "IRT",
      callback_url: INPUT.callbackUrl,
      description: "خرید دوره",
      metadata: { order_id: "RR-ABC123", mobile: "09120000001" },
    });
  });

  it("never opens a payment without code 100 + authority; errors never carry the merchant id", async () => {
    const { provider, fetchMock } = make();
    const answers: Array<[number, unknown]> = [
      [400, { data: {}, errors: [{ code: -9, message: "amount is not valid" }] }],
      [200, { data: { code: 101, message: "verified" }, errors: [] }],
      [500, { data: {}, errors: [{ code: -500, message: "server" }] }],
      [200, null],
    ];
    const results: unknown[] = [];
    for (const [status, body] of answers) {
      fetchMock.mockResolvedValue(jsonResponse(status, body));
      results.push(await provider.request(INPUT));
    }
    fetchMock.mockRejectedValue(new TypeError("fetch failed m-1"));
    results.push(await provider.request(INPUT));
    expect(results).toEqual([
      { ok: false, error: "amount is not valid" },
      { ok: false, error: "verified" },
      { ok: false, error: "server" },
      { ok: false, error: "HTTP 200" },
      { ok: false, error: "network" },
    ]);
  });

  it("verifies with OUR stored amount and maps codes: 100 → PAID, 101 → ALREADY_VERIFIED, others → UNPAID, 5xx → ERROR", async () => {
    const { provider, fetchMock } = make();
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        data: { code: 100, message: "success", ref_id: 123456789, card_pan: "5041******0412" },
        errors: [],
      }),
    );
    expect(await provider.verify(VERIFY)).toEqual({ outcome: "PAID", reference: "123456789" });
    const [url, init] = lastCall(fetchMock);
    expect(url).toBe("https://payment.zarinpal.com/pg/v4/payment/verify.json");
    // currency IRT repeats the unit the request was made in: the verify amount must be read as
    // toman too (without it the panel default interprets the amount as rial → a 10× mismatch)
    expect(JSON.parse(init.body as string)).toEqual({
      merchant_id: "m-1",
      authority: "AUTH123",
      amount: 150_000,
      currency: "IRT",
    });

    fetchMock.mockResolvedValue(
      jsonResponse(200, { data: { code: 101, message: "verified before" }, errors: [] }),
    );
    expect(await provider.verify(VERIFY)).toEqual({ outcome: "ALREADY_VERIFIED", reference: "101" });
    fetchMock.mockResolvedValue(
      jsonResponse(400, { data: {}, errors: [{ code: -51, message: "session not found" }] }),
    );
    expect(await provider.verify(VERIFY)).toEqual({ outcome: "UNPAID", detail: "session not found" });
    fetchMock.mockResolvedValue(jsonResponse(200, { data: { code: 100, message: "success" }, errors: [] })); // no ref_id → still verified
    expect(await provider.verify(VERIFY)).toEqual({ outcome: "PAID", reference: "100" });
    fetchMock.mockResolvedValue(jsonResponse(503, { data: {}, errors: [{ code: -500, message: "busy" }] }));
    expect(await provider.verify(VERIFY)).toEqual({ outcome: "ERROR", detail: "HTTP 503" });
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    expect(await provider.verify(VERIFY)).toEqual({ outcome: "ERROR", detail: "network" });
  });

  it("drops a phone that is not an Iranian mobile", () => {
    expect(toIranMobile("+989120000001")).toBe("09120000001");
    expect(toIranMobile("+447911123456")).toBeUndefined();
    expect(toIranMobile(null)).toBeUndefined();
  });
});

describe("IdpayProvider (v1.1)", () => {
  const make = (sandbox: boolean) => {
    const fetchMock = jest.fn<FetchCall>();
    const provider = new IdpayProvider(
      { apiKey: "key-1", baseUrl: "https://api.idpay.ir/v1.1", sandbox, timeoutMs: 2000 },
      fetchMock as unknown as typeof fetch,
    );
    return { provider, fetchMock };
  };

  it("creates a payment in RIAL (×10) with the API key header; X-SANDBOX only in sandbox", async () => {
    const live = make(false);
    live.fetchMock.mockResolvedValue(jsonResponse(201, { id: "TX1", link: "https://idpay.ir/p/ws/TX1" }));
    expect(await live.provider.request(INPUT)).toEqual({
      ok: true,
      authority: "TX1",
      payUrl: "https://idpay.ir/p/ws/TX1",
    });
    const [url, init] = lastCall(live.fetchMock);
    expect(url).toBe("https://api.idpay.ir/v1.1/payment");
    expect(init.headers).toEqual({
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-API-KEY": "key-1",
    });
    expect(JSON.parse(init.body as string)).toEqual({
      order_id: "RR-ABC123",
      amount: 1_500_000,
      callback: INPUT.callbackUrl,
      desc: "خرید دوره",
      phone: "09120000001",
    });

    const sand = make(true);
    sand.fetchMock.mockResolvedValue(
      jsonResponse(201, { id: "TX2", link: "https://idpay.ir/p/ws-sandbox/d2" }),
    );
    expect((await sand.provider.request(INPUT)).ok).toBe(true);
    expect(lastCall(sand.fetchMock)[1].headers).toMatchObject({ "X-API-KEY": "key-1", "X-SANDBOX": "1" });
  });

  it("reports the gateway's error body and never opens a payment without id + link", async () => {
    const { provider, fetchMock } = make(false);
    fetchMock.mockResolvedValue(jsonResponse(403, { error_code: 41, error_message: "order id is invalid" }));
    expect(await provider.request(INPUT)).toEqual({ ok: false, error: "order id is invalid" });
    fetchMock.mockResolvedValue(jsonResponse(201, { id: "only-id" }));
    expect(await provider.request(INPUT)).toEqual({ ok: false, error: "HTTP 201" });
    fetchMock.mockRejectedValue(new TypeError("x"));
    expect(await provider.request(INPUT)).toEqual({ ok: false, error: "network" });
  });

  it("verifies by id + order id and maps status: 100/200 → PAID, 101 → ALREADY_VERIFIED, 10 → PENDING, else UNPAID, 5xx → ERROR", async () => {
    const { provider, fetchMock } = make(false);
    fetchMock.mockResolvedValue(jsonResponse(200, { status: 100, track_id: 555, id: "TX1" }));
    expect(await provider.verify(VERIFY)).toEqual({ outcome: "PAID", reference: "555" });
    const [url, init] = lastCall(fetchMock);
    expect(url).toBe("https://api.idpay.ir/v1.1/payment/verify");
    expect(JSON.parse(init.body as string)).toEqual({ id: "AUTH123", order_id: "RR-ABC123" });

    // the echoed amount (rial) must match OUR toman amount ×10 — otherwise nothing is concluded
    fetchMock.mockResolvedValue(
      jsonResponse(200, { status: 100, track_id: 560, amount: VERIFY.amountToman * 10 }),
    );
    expect(await provider.verify(VERIFY)).toEqual({ outcome: "PAID", reference: "560" });
    fetchMock.mockResolvedValue(
      jsonResponse(200, { status: 100, track_id: 561, amount: VERIFY.amountToman * 10 - 1000 }),
    );
    expect(await provider.verify(VERIFY)).toEqual({ outcome: "ERROR", detail: "amount mismatch" });

    fetchMock.mockResolvedValue(jsonResponse(200, { status: 200, track_id: 556 }));
    expect(await provider.verify(VERIFY)).toEqual({ outcome: "ALREADY_VERIFIED", reference: "556" });
    fetchMock.mockResolvedValue(jsonResponse(200, { status: 101, track_id: 557 }));
    expect(await provider.verify(VERIFY)).toEqual({ outcome: "ALREADY_VERIFIED", reference: "557" });
    fetchMock.mockResolvedValue(jsonResponse(200, { status: "10", track_id: 558 }));
    expect(await provider.verify(VERIFY)).toEqual({ outcome: "PENDING", detail: "در انتظار تأیید بانک" });
    fetchMock.mockResolvedValue(jsonResponse(200, { status: 7, track_id: 559 }));
    expect(await provider.verify(VERIFY)).toEqual({ outcome: "UNPAID", detail: "انصراف از پرداخت" });
    fetchMock.mockResolvedValue(
      jsonResponse(404, { error_code: 404, error_message: "transaction not found" }),
    );
    expect(await provider.verify(VERIFY)).toEqual({ outcome: "UNPAID", detail: "transaction not found" });
    fetchMock.mockResolvedValue(jsonResponse(500, null));
    expect(await provider.verify(VERIFY)).toEqual({ outcome: "ERROR", detail: "HTTP 500" });
  });
});

describe("FakeGateway (development/tests only)", () => {
  it("answers like a gateway: unknown authority = not paid, recorded outcome decides, failures can be scripted", async () => {
    const fake = new FakeGateway("idpay", "http://127.0.0.1:3000");
    const first = await fake.request(INPUT);
    const second = await fake.request(INPUT);
    expect(first.ok && first.authority).not.toBe(second.ok && second.authority);
    expect(first).toMatchObject({
      ok: true,
      payUrl: expect.stringMatching(/^http:\/\/127\.0\.0\.1:3000\/#\/pay\/fake\?gateway=idpay&authority=/),
    });
    expect(fake.requests).toHaveLength(2);
    const input = {
      amountToman: INPUT.amountToman,
      authority: (first as { authority: string }).authority,
      gatewayOrderId: "RR-ABC123",
    };
    expect(await fake.verify(input)).toEqual({ outcome: "UNPAID", detail: "پرداخت انجام نشده است" });
    fake.setOutcome(input.authority, "PAID");
    expect(await fake.verify(input)).toMatchObject({ outcome: "PAID" });
    fake.setOutcome(input.authority, "UNPAID");
    expect(await fake.verify(input)).toMatchObject({ outcome: "UNPAID" });
    fake.failNextVerify = true;
    expect(await fake.verify(input)).toEqual({ outcome: "ERROR", detail: "network" });
    fake.failNextRequest = true;
    expect(await fake.request(INPUT)).toEqual({ ok: false, error: "fake gateway unavailable" });
    expect(await fake.request(INPUT)).toMatchObject({ ok: true }); // one-shot
  });
});
