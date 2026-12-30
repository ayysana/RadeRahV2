import { Injectable } from "@nestjs/common";
import nodemailer, { type Transporter } from "nodemailer";
import { Inject } from "@nestjs/common";
import { AppConfigService } from "../config/index.js";

/** Anything holding a validated environment (Nest AppConfigService or a CLI-built object). */
type EnvHolder = Pick<AppConfigService, "env">;

export interface MailMessage {
  to: string;
  subject: string;
  /** HTML body (must be escaped by the caller/template) */
  html: string;
  text: string;
}

export interface MailDeliveryResult {
  provider: string;
  status: "SENT" | "FAILED";
  messageId?: string;
  error?: string;
}

export interface MailProvider {
  readonly name: string;
  send(message: MailMessage): Promise<MailDeliveryResult>;
}

/** SMTP (STARTTLS or TLS) — production provider. */
export class SmtpMailProvider implements MailProvider {
  readonly name = "smtp";
  private readonly transporter: Transporter;

  constructor(
    host: string,
    port: number,
    secure: boolean,
    user: string,
    pass: string,
    private readonly from: string,
  ) {
    if (!host) throw new Error("SMTP_HOST is required");
    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: user || pass ? { user, pass } : undefined,
      connectionTimeout: 10_000,
      socketTimeout: 20_000,
      // never send credentials or mail in the clear: STARTTLS must succeed (unless TLS is implicit)
      requireTLS: !secure,
      tls: { minVersion: "TLSv1.2" },
    });
  }

  async send(message: MailMessage): Promise<MailDeliveryResult> {
    try {
      const info = await this.transporter.sendMail({
        from: this.from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
      return { provider: this.name, status: "SENT", messageId: info.messageId };
    } catch (e) {
      return { provider: this.name, status: "FAILED", error: e instanceof Error ? e.message : "smtp error" };
    }
  }
}

/** Development-only: prints the message to the terminal (stderr), never through the application logger. */
export class ConsoleMailProvider implements MailProvider {
  readonly name = "console";

  constructor(private readonly write: (line: string) => void = (l) => process.stderr.write(`${l}\n`)) {}

  async send(message: MailMessage): Promise<MailDeliveryResult> {
    this.write(
      `\n  ┌─ [DEV MAIL] to: ${message.to} ─────────────────────────────\n  │  ${message.subject}\n  │  ${message.text.replace(/\n/g, "\n  │  ")}\n  └───────────────────────────────────────────────────────\n`,
    );
    return { provider: this.name, status: "SENT", messageId: "console" };
  }
}

/** Test/CI provider that records messages. */
export class MockMailProvider implements MailProvider {
  readonly name = "mock";
  readonly sent: MailMessage[] = [];
  failNext = false;

  async send(message: MailMessage): Promise<MailDeliveryResult> {
    if (this.failNext) {
      this.failNext = false;
      return { provider: this.name, status: "FAILED", error: "mock failure" };
    }
    this.sent.push(message);
    return { provider: this.name, status: "SENT", messageId: `mock-${this.sent.length}` };
  }
}

/**
 * E-mail delivery abstraction (SMTP). Production refuses console/mock. Delivery logs and retries
 * live in the notifications module (Phase 7); templates in ./templates.ts.
 */
@Injectable()
export class MailService {
  readonly provider: MailProvider;
  readonly from: string;

  constructor(@Inject(AppConfigService) config: EnvHolder) {
    const env = config.env;
    this.from = env.MAIL_FROM;
    this.provider =
      env.MAIL_PROVIDER === "smtp"
        ? new SmtpMailProvider(
            env.SMTP_HOST,
            env.SMTP_PORT,
            env.SMTP_SECURE,
            env.SMTP_USER,
            env.SMTP_PASS,
            this.from,
          )
        : env.MAIL_PROVIDER === "mock"
          ? new MockMailProvider()
          : new ConsoleMailProvider();
  }

  send(message: MailMessage): Promise<MailDeliveryResult> {
    return this.provider.send(message);
  }
}
