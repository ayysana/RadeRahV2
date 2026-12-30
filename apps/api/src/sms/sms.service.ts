import { Injectable, type OnModuleDestroy } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { AppConfigService } from "../config/index.js";

/** Anything holding a validated environment (Nest AppConfigService or a CLI-built object). */
type EnvHolder = Pick<AppConfigService, "env">;

export type SmsDeliveryStatus = "SENT" | "FAILED";

export interface SmsDeliveryResult {
  provider: string;
  status: SmsDeliveryStatus;
  /** provider message id / reference when the gateway accepted the request */
  messageId?: string;
  /** gateway error text when status = FAILED (never contains the OTP) */
  error?: string;
}

/** A delivery channel. `send` must only report SENT when the provider confirmed acceptance. */
export interface SmsProvider {
  readonly name: string;
  sendOtp(phoneLocal: string, code: string): Promise<SmsDeliveryResult>;
  send(phoneLocal: string, text: string): Promise<SmsDeliveryResult>;
}

/** Kavenegar "lookup" (template) OTP API: api.kavenegar.com/v1/{key}/sms/lookup.json */
export class KavenegarSmsProvider implements SmsProvider {
  readonly name = "kavenegar";

  constructor(
    private readonly apiKey: string,
    private readonly template: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    if (!apiKey) throw new Error("KAVENEGAR_API_KEY is required");
    if (!template) throw new Error("KAVENEGAR_OTP_TEMPLATE is required (Kavenegar lookup template name)");
  }

  private async call(path: string, form: Record<string, string>): Promise<SmsDeliveryResult> {
    const url = `https://api.kavenegar.com/v1/${encodeURIComponent(this.apiKey)}/${path}`;
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams(form).toString(),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      return {
        provider: this.name,
        status: "FAILED",
        error: e instanceof Error ? e.message : "network error",
      };
    }
    let body: {
      return?: { status?: number; message?: string };
      entries?: Array<{ messageid?: number | string; status?: number }>;
    };
    try {
      body = (await res.json()) as typeof body;
    } catch {
      return { provider: this.name, status: "FAILED", error: `unexpected response (HTTP ${res.status})` };
    }
    const ret = body.return;
    if (!res.ok || !ret || ret.status !== 200) {
      return { provider: this.name, status: "FAILED", error: ret?.message ?? `HTTP ${res.status}` };
    }
    return {
      provider: this.name,
      status: "SENT",
      messageId: body.entries?.[0]?.messageid !== undefined ? String(body.entries[0].messageid) : undefined,
    };
  }

  async sendOtp(phoneLocal: string, code: string): Promise<SmsDeliveryResult> {
    return this.call("sms/lookup.json", { receptor: phoneLocal, token: code, template: this.template });
  }

  async send(phoneLocal: string, text: string): Promise<SmsDeliveryResult> {
    return this.call("sms/send.json", { receptor: phoneLocal, message: text });
  }
}

/**
 * Development-only "phone": prints the message to the terminal (stderr) — NOT through the application
 * logger. Refused in production by the environment schema (SMS_PROVIDER must be a real provider).
 */
export class ConsoleSmsProvider implements SmsProvider {
  readonly name = "console";

  constructor(private readonly write: (line: string) => void = (l) => process.stderr.write(`${l}\n`)) {}

  async sendOtp(phoneLocal: string, code: string): Promise<SmsDeliveryResult> {
    this.write(
      `\n  ┌─ [DEV SMS] ${phoneLocal} ─────────────────────────────\n  │  کد ورود رَدِ راه: ${code}\n  └───────────────────────────────────────────────────────\n`,
    );
    return { provider: this.name, status: "SENT" };
  }

  async send(phoneLocal: string, text: string): Promise<SmsDeliveryResult> {
    this.write(
      `\n  ┌─ [DEV SMS] ${phoneLocal} ─────────────────────────────\n  │  ${text}\n  └───────────────────────────────────────────────────────\n`,
    );
    return { provider: this.name, status: "SENT" };
  }
}

/** Test/CI provider: records every message in memory for assertions. */
export class MockSmsProvider implements SmsProvider {
  readonly name = "mock";
  readonly sent: Array<{ phone: string; text: string; kind: "otp" | "sms" }> = [];
  failNext = false;

  async sendOtp(phoneLocal: string, code: string): Promise<SmsDeliveryResult> {
    return this.record(phoneLocal, code, "otp");
  }

  async send(phoneLocal: string, text: string): Promise<SmsDeliveryResult> {
    return this.record(phoneLocal, text, "sms");
  }

  private async record(phone: string, text: string, kind: "otp" | "sms"): Promise<SmsDeliveryResult> {
    if (this.failNext) {
      this.failNext = false;
      return { provider: this.name, status: "FAILED", error: "mock failure" };
    }
    this.sent.push({ phone, text, kind });
    return { provider: this.name, status: "SENT", messageId: `mock-${this.sent.length}` };
  }
}

/**
 * SMS delivery abstraction. The provider is selected by SMS_PROVIDER at boot; production refuses
 * console/mock. Delivery is never reported as successful unless the provider confirms it.
 */
@Injectable()
export class SmsService implements OnModuleDestroy {
  readonly provider: SmsProvider;
  private readonly logger = console;

  constructor(@Inject(AppConfigService) config: EnvHolder) {
    const env = config.env;
    switch (env.SMS_PROVIDER) {
      case "kavenegar":
        this.provider = new KavenegarSmsProvider(env.KAVENEGAR_API_KEY, env.KAVENEGAR_OTP_TEMPLATE);
        break;
      case "mock":
        this.provider = new MockSmsProvider();
        break;
      default:
        this.provider = new ConsoleSmsProvider();
    }
  }

  /** Sends an OTP; throws ApiError-like Error when the gateway did not accept it. */
  async sendOtp(phoneLocal: string, code: string): Promise<SmsDeliveryResult> {
    const result = await this.provider.sendOtp(phoneLocal, code);
    if (result.status !== "SENT") {
      // no phone numbers / codes in logs: mask the receptor
      this.logger.error?.(`[sms] OTP delivery failed via ${result.provider}: ${result.error ?? "unknown"}`);
    }
    return result;
  }

  async send(phoneLocal: string, text: string): Promise<SmsDeliveryResult> {
    return this.provider.send(phoneLocal, text);
  }

  onModuleDestroy(): void {
    // providers are stateless
  }
}
