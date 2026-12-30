/**
 * Configuration pre-flight — runs the API's own environment validation WITHOUT booting the app.
 *
 * `scripts/deploy.sh` runs this inside the freshly built API image before anything on the running
 * stack is touched, so a bad value (SMS_PROVIDER, a missing key, a non-https PUBLIC_WEB_URL…)
 * fails the deploy at the right moment: before the old containers are stopped, before the
 * database is migrated — never as a crash-looping new API behind the old web container.
 *
 * The environment arrives from the orchestrator (docker run --env-file), exactly like the real API
 * process receives it; unknown keys (RR_*, GARAGE_*…) are simply ignored like at boot.
 *
 * Exit codes: 0 = configuration valid, 1 = invalid (the message lists every problem).
 */
import { validateEnv } from "../config/env.js";

try {
  validateEnv({ ...process.env });
  console.log(
    `API configuration valid (NODE_ENV=${process.env.NODE_ENV ?? "development"}). ` +
      "The API image will boot with this environment.",
  );
} catch (err) {
  console.error(`RadeRah API refused to start:\n${err instanceof Error ? err.message : err}`);
  process.exit(1);
}
