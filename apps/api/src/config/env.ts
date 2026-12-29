import { z } from "zod";


const baseSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default("0.0.0.0"),
  /** Build identifier shown by health (CI injects the git SHA) */
  APP_VERSION: z.string().trim().min(1).max(64).default("2.0.0"),
  LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error", "fatal"]).default("info"),

  DATABASE_URL: z
    .string()
    .min(1)
    .refine((u) => /^(postgres|postgresql):\/\//.test(u), "must be a postgresql:// connection string"),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(200).default(10),
  DATABASE_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(0).default(30_000),
  DATABASE_QUERY_TIMEOUT_MS: z.coerce.number().int().min(0).default(60_000),

  CORS_ORIGINS: z.string().default(""),
  CORS_MAX_AGE_SECONDS: z.coerce.number().int().min(0).max(86_400).default(600),
  TRUST_PROXY: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
});

export type Env = z.infer<typeof baseSchema>;

/** Environment schema with conditional hardening for production. */
export const envSchema = baseSchema.superRefine((env, ctx) => {
  if (env.NODE_ENV !== "production") return;
  if (!env.CORS_ORIGINS.trim()) {
    ctx.addIssue({ code: "custom", path: ["CORS_ORIGINS"], message: "production requires an explicit CORS allow-list" });
  }
  for (const origin of env.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean)) {
    if (origin === "*") {
      ctx.addIssue({ code: "custom", path: ["CORS_ORIGINS"], message: 'wildcard "*" is not allowed in production' });
    } else if (!/^https:\/\/[^\s/]+$/.test(origin)) {
      ctx.addIssue({ code: "custom", path: ["CORS_ORIGINS"], message: `origin "${origin}" must be an exact https:// origin` });
    }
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
