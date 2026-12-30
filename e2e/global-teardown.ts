/** E2E global teardown: stop the API the setup started (the web server is managed by Playwright). */
import { readFileSync, rmSync } from "node:fs";

export default async function globalTeardown(): Promise<void> {
  try {
    const state = JSON.parse(readFileSync("e2e/.setup/state.json", "utf8")) as { apiPid?: number };
    if (state.apiPid) {
      try {
        process.kill(state.apiPid, "SIGTERM");
      } catch {
        /* already gone */
      }
    }
  } catch {
    /* setup failed before writing the state */
  }
  if (!process.env.E2E_KEEP_SETUP) rmSync("e2e/.setup", { recursive: true, force: true });
}
