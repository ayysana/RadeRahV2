import { z } from "zod";

/** "true"/"false" strings from environment files → boolean */

/** Object-storage settings shared by the API and the seed script (parsed with the same defaults). */
export const storageEnvSchema = z.object({
  STORAGE_DRIVER: z.enum(["memory", "local", "s3"]).default("memory"),
  /** `local` keeps objects in this directory (development on a laptop without an object store); relative = API cwd */
  STORAGE_LOCAL_DIR: z.string().trim().min(1).default(".storage"),
  S3_ENDPOINT: z.string().trim().default(""),
  /** https origin presigned download links are signed for (nginx → object store); empty = same as S3_ENDPOINT */
  S3_PUBLIC_ENDPOINT: z.string().trim().default(""),
  /** must equal the storage service's region (Garage: `s3_region` in its config; ours is "raderah") */
  S3_REGION: z.string().trim().default("raderah"),
  S3_BUCKET: z.string().trim().default(""),
  S3_ACCESS_KEY_ID: z.string().default(""),
  S3_SECRET_ACCESS_KEY: z.string().default(""),
  /** Garage and most S3-compatible services use path-style addressing */
  S3_FORCE_PATH_STYLE: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
});

const baseSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default("0.0.0.0"),
  /** Build identifier shown by health (CI injects the git SHA) */
  APP_VERSION: z.string().trim().min(1).max(64).default("2.0.0"),
  LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error", "fatal"]).default("info"),

  // ---- database ----
  DATABASE_URL: z
    .string()
    .min(1)
    .refine((u) => /^(postgres|postgresql):\/\//.test(u), "must be a postgresql:// connection string"),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(200).default(10),
  DATABASE_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(0).default(30_000),
  DATABASE_QUERY_TIMEOUT_MS: z.coerce.number().int().min(0).default(60_000),

  // ---- shared state (rate limits/locks across API replicas) ----
  REDIS_URL: z.string().trim().default(""),

  // ---- http ----
  CORS_ORIGINS: z.string().default(""),
  CORS_MAX_AGE_SECONDS: z.coerce.number().int().min(0).max(86_400).default(600),
  TRUST_PROXY: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  /** Registrable domain for cookies; empty = host-only cookie */
  COOKIE_DOMAIN: z.string().trim().default(""),
  /** Public base URL of the web app — used only for links in outgoing e-mails (no secrets ever) */
  PUBLIC_WEB_URL: z.string().trim().default("http://localhost:3000"),

  // ---- secrets (base64, 32 bytes) / HMAC ----
  OTP_HMAC_SECRET: z.string().trim().min(32, "OTP_HMAC_SECRET must be at least 32 characters"),
  MFA_ENCRYPTION_KEY: z
    .string()
    .trim()
    .refine(
      (v) => Buffer.from(v, "base64").length === 32,
      "MFA_ENCRYPTION_KEY must be base64 of exactly 32 bytes",
    ),
  FIELD_ENCRYPTION_KEY: z
    .string()
    .trim()
    .refine(
      (v) => Buffer.from(v, "base64").length === 32,
      "FIELD_ENCRYPTION_KEY must be base64 of exactly 32 bytes",
    ),

  // ---- sessions ----
  SESSION_TTL_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 90)
    .default(24 * 30),
  SESSION_IDLE_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 90)
    .default(24 * 7),
  STAFF_SESSION_TTL_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 30)
    .default(12),

  // ---- one-time passwords (student phone login) ----
  OTP_TTL_SECONDS: z.coerce.number().int().min(30).max(900).default(120),
  OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(15).max(900).default(90),
  OTP_MAX_PER_PHONE_PER_HOUR: z.coerce.number().int().min(1).max(50).default(5),
  OTP_MAX_PER_IP_PER_HOUR: z.coerce.number().int().min(1).max(500).default(20),
  OTP_VERIFY_MAX_ATTEMPTS_PER_PHONE_PER_HOUR: z.coerce.number().int().min(1).max(100).default(10),

  // ---- staff login / MFA ----
  LOGIN_MAX_FAILURES: z.coerce.number().int().min(1).max(50).default(5),
  LOGIN_LOCK_MINUTES: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 60)
    .default(15),
  MFA_CHALLENGE_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
  STAFF_INVITATION_TTL_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 30)
    .default(72),

  // ---- SMS (OTP + notifications) ----
  SMS_PROVIDER: z.enum(["console", "mock", "kavenegar"]).default("console"),
  KAVENEGAR_API_KEY: z.string().trim().default(""),
  KAVENEGAR_OTP_TEMPLATE: z.string().trim().default(""),

  // ---- e-mail ----
  MAIL_PROVIDER: z.enum(["console", "mock", "smtp"]).default("console"),
  SMTP_HOST: z.string().trim().default(""),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  SMTP_USER: z.string().default(""),
  SMTP_PASS: z.string().default(""),
  MAIL_FROM: z.string().trim().default("no-reply@raderah.ir"),

  // ---- SpotPlayer (video licences + web player cookie sync) ----
  SPOTPLAYER_PROVIDER: z.enum(["mock", "panel"]).default("mock"),
  SPOTPLAYER_API_KEY: z.string().trim().default(""),
  SPOTPLAYER_PANEL_URL: z.string().trim().default("https://panel.spotplayer.ir"),
  SPOTPLAYER_APP_URL: z.string().trim().default("https://app.spotplayer.ir"),
  /** create licences with SpotPlayer's "test" flag (never in production) */
  SPOTPLAYER_TEST_MODE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  /** web-player devices allowed per licence (SpotPlayer device p6, 0–99) */
  SPOTPLAYER_WEB_DEVICES: z.coerce.number().int().min(0).max(99).default(1),
  SPOTPLAYER_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(10_000),
  /** outbound cookie-sync requests per IP per minute (/spotx) */
  SPOTX_MAX_PER_IP_PER_MINUTE: z.coerce.number().int().min(1).max(600).default(30),

  // ---- object storage (S3 compatible: Garage, ArvanCloud, Liara Space, …) ----
  // Exported on its own so that scripts which only need storage (the database seed) parse the same
  // definitions as the API instead of duplicating them.
  ...storageEnvSchema.shape,
  /** largest upload accepted through the API (multipart bodies are rejected above this) */
  UPLOAD_MAX_MB: z.coerce.number().int().min(1).max(200).default(25),
  /** download links handed to clients stay valid this long */
  DOWNLOAD_LINK_SECONDS: z.coerce.number().int().min(60).max(7 * 86_400).default(600),

  // ---- Roomit (online classroom links per course) ----
  /**
   * Comma-separated host names a course's Roomit link may point to (exact host or a subdomain).
   * Empty = any absolute http(s) link is accepted. Set it once the real Roomit domain is confirmed so
   * a mistyped or foreign link can never be handed to enrolled learners.
   */
  ROOMIT_ALLOWED_HOSTS: z.string().trim().default(""),
  /* ───────── payments (Phase 5) ───────── */
  /** `disabled` (online payments off) | `zarinpal` | `idpay` | `fake` (tests only — refused in production) */
  PAYMENT_PROVIDER: z.enum(["disabled", "zarinpal", "idpay", "fake"]).default("disabled"),
  /** gateway sandbox mode — refused in production (no sandbox/mock payments on a live site) */
  PAYMENT_SANDBOX: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  /** merchant id from the ZarinPal panel (required when PAYMENT_PROVIDER=zarinpal) */
  ZARINPAL_MERCHANT_ID: z.string().trim().default(""),
  /** API key from the IDPay dashboard (required when PAYMENT_PROVIDER=idpay) */
  IDPAY_API_KEY: z.string().trim().default(""),
  /** gateway base URLs — only overridden for tests or an approved proxy */
  ZARINPAL_BASE_URL: z.string().trim().url().default("https://payment.zarinpal.com"),
  IDPAY_BASE_URL: z.string().trim().url().default("https://api.idpay.ir/v1.1"),
  /** outbound gateway call timeout */
  PAYMENT_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(60_000).default(15_000),
});

export type Env = z.infer<typeof baseSchema>;

/** Environment schema with conditional hardening for production. */
export const envSchema = baseSchema.superRefine((env, ctx) => {
  if (env.NODE_ENV !== "production") return;

  if (!env.REDIS_URL.trim()) {
    ctx.addIssue({
      code: "custom",
      path: ["REDIS_URL"],
      message: "production requires Redis (shared rate limits across replicas)",
    });
  }
  if (!env.CORS_ORIGINS.trim()) {
    ctx.addIssue({
      code: "custom",
      path: ["CORS_ORIGINS"],
      message: "production requires an explicit CORS allow-list",
    });
  }
  for (const origin of env.CORS_ORIGINS.split(",")
    .map((s) => s.trim())
    .filter(Boolean)) {
    if (origin === "*") {
      ctx.addIssue({
        code: "custom",
        path: ["CORS_ORIGINS"],
        message: 'wildcard "*" is not allowed in production',
      });
    } else if (!/^https:\/\/[^\s/]+$/.test(origin)) {
      ctx.addIssue({
        code: "custom",
        path: ["CORS_ORIGINS"],
        message: `origin "${origin}" must be an exact https:// origin`,
      });
    }
  }
  if (env.SMS_PROVIDER !== "kavenegar") {
    ctx.addIssue({
      code: "custom",
      path: ["SMS_PROVIDER"],
      message: "production must use a real SMS provider (kavenegar); console/mock are refused",
    });
  } else if (!env.KAVENEGAR_API_KEY) {
    ctx.addIssue({
      code: "custom",
      path: ["KAVENEGAR_API_KEY"],
      message: "KAVENEGAR_API_KEY is required when SMS_PROVIDER=kavenegar",
    });
  }
  if (env.MAIL_PROVIDER !== "smtp") {
    ctx.addIssue({
      code: "custom",
      path: ["MAIL_PROVIDER"],
      message: "production must use a real SMTP account (MAIL_PROVIDER=smtp)",
    });
  } else if (!env.SMTP_HOST) {
    ctx.addIssue({
      code: "custom",
      path: ["SMTP_HOST"],
      message: "SMTP_HOST is required when MAIL_PROVIDER=smtp",
    });
  }
  if (env.STORAGE_DRIVER !== "s3") {
    ctx.addIssue({
      code: "custom",
      path: ["STORAGE_DRIVER"],
      message: "production requires S3-compatible storage (STORAGE_DRIVER=s3); the in-memory and local-directory drivers are refused",
    });
  } else {
    for (const key of ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const) {
      if (!env[key]) ctx.addIssue({ code: "custom", path: [key], message: `${key} is required when STORAGE_DRIVER=s3` });
    }
    // Presigned links are signed for S3_PUBLIC_ENDPOINT and reach browsers through nginx, so the API may talk to
    // the object store over plaintext only on the private container network (same trust level as PostgreSQL/Redis).
    if (env.S3_PUBLIC_ENDPOINT && !/^https:\/\/[^\s/]+$/.test(env.S3_PUBLIC_ENDPOINT)) {
      ctx.addIssue({
        code: "custom",
        path: ["S3_PUBLIC_ENDPOINT"],
        message: "S3_PUBLIC_ENDPOINT must be an exact https:// origin (presigned links are served to browsers through it)",
      });
    }
    if (env.S3_ENDPOINT && !/^https:\/\/\S+$/.test(env.S3_ENDPOINT) && !env.S3_PUBLIC_ENDPOINT) {
      ctx.addIssue({
        code: "custom",
        path: ["S3_ENDPOINT"],
        message:
          "production requires an https:// S3_ENDPOINT, or a private-network http:// endpoint together with S3_PUBLIC_ENDPOINT=https://…",
      });
    }
  }
  if (env.SPOTPLAYER_PROVIDER !== "panel") {
    ctx.addIssue({
      code: "custom",
      path: ["SPOTPLAYER_PROVIDER"],
      message: "production must use the real SpotPlayer panel API (SPOTPLAYER_PROVIDER=panel); mock is refused",
    });
  } else if (!env.SPOTPLAYER_API_KEY) {
    ctx.addIssue({
      code: "custom",
      path: ["SPOTPLAYER_API_KEY"],
      message: "SPOTPLAYER_API_KEY is required when SPOTPLAYER_PROVIDER=panel",
    });
  }
  for (const [name, value] of [
    ["SPOTPLAYER_PANEL_URL", env.SPOTPLAYER_PANEL_URL],
    ["SPOTPLAYER_APP_URL", env.SPOTPLAYER_APP_URL],
  ] as const) {
    if (!/^https:\/\/[^\s/]+$/.test(value)) {
      ctx.addIssue({ code: "custom", path: [name], message: `${name} must be an exact https:// origin` });
    }
  }
  if (env.SPOTPLAYER_TEST_MODE) {
    ctx.addIssue({ code: "custom", path: ["SPOTPLAYER_TEST_MODE"], message: "test licences are refused in production" });
  }
  if (env.PAYMENT_PROVIDER === "fake") {
    ctx.addIssue({
      code: "custom",
      path: ["PAYMENT_PROVIDER"],
      message: "production never runs a fake gateway: PAYMENT_PROVIDER must be zarinpal, idpay or disabled",
    });
  } else if (env.PAYMENT_PROVIDER === "zarinpal" && !env.ZARINPAL_MERCHANT_ID) {
    ctx.addIssue({ code: "custom", path: ["ZARINPAL_MERCHANT_ID"], message: "ZARINPAL_MERCHANT_ID is required when PAYMENT_PROVIDER=zarinpal" });
  } else if (env.PAYMENT_PROVIDER === "idpay" && !env.IDPAY_API_KEY) {
    ctx.addIssue({ code: "custom", path: ["IDPAY_API_KEY"], message: "IDPAY_API_KEY is required when PAYMENT_PROVIDER=idpay" });
  }
  if (env.PAYMENT_SANDBOX) {
    ctx.addIssue({ code: "custom", path: ["PAYMENT_SANDBOX"], message: "gateway sandbox mode is refused in production" });
  }
  if (env.PAYMENT_PROVIDER !== "disabled" && !env.ZARINPAL_BASE_URL.startsWith("https://") && env.PAYMENT_PROVIDER === "zarinpal") {
    ctx.addIssue({ code: "custom", path: ["ZARINPAL_BASE_URL"], message: "production requires an https:// ZARINPAL_BASE_URL" });
  }
  if (env.PAYMENT_PROVIDER === "idpay" && !env.IDPAY_BASE_URL.startsWith("https://")) {
    ctx.addIssue({ code: "custom", path: ["IDPAY_BASE_URL"], message: "production requires an https:// IDPAY_BASE_URL" });
  }
  if (env.COOKIE_DOMAIN) {
    ctx.addIssue({
      code: "custom",
      path: ["COOKIE_DOMAIN"],
      message:
        "production must leave COOKIE_DOMAIN empty: the SPA and the API share one host (bundled nginx) and session cookies are host-only `__Host-`",
    });
  }
  if (!env.TRUST_PROXY) {
    ctx.addIssue({
      code: "custom",
      path: ["TRUST_PROXY"],
      message: "production runs behind nginx: TRUST_PROXY must be true (trusted client IPs)",
    });
  }
  if (!/^https:\/\/\S+$/.test(env.PUBLIC_WEB_URL)) {
    ctx.addIssue({
      code: "custom",
      path: ["PUBLIC_WEB_URL"],
      message: "production requires an https:// PUBLIC_WEB_URL (links in e-mails)",
    });
  }
  if (env.MFA_ENCRYPTION_KEY === env.FIELD_ENCRYPTION_KEY) {
    ctx.addIssue({
      code: "custom",
      path: ["MFA_ENCRYPTION_KEY"],
      message: "MFA_ENCRYPTION_KEY and FIELD_ENCRYPTION_KEY must be different keys",
    });
  }
});

export function formatEnvError(error: z.ZodError): string {
  return z
    .prettifyError(error)
    .split("\n")
    .filter(Boolean)
    .map((l) => "  • " + l.trim())
    .join("\n");
}

/**
 * Validate a raw environment object. Throws with every problem listed (never partially configured).
 * Used by ConfigModule (validate hook) and by CLI scripts (seed, admin bootstrap).
 */
export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`Invalid environment configuration:\n${formatEnvError(result.error)}`);
  }
  return result.data;
}
