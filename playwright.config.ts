/**
 * End-to-end tests (Phase 9): real browser → production web build → real API → PostgreSQL + Redis.
 * `e2e/global-setup.ts` prepares a dedicated database, starts the API (console SMS/mail, fake
 * gateway, in-memory storage) and creates the first staff invitation; the OTP codes and the
 * invitation link are read from what the console providers print — nothing is mocked in the app.
 *
 *   npm run build -w @raderah/api && npm run test:e2e        (E2E_DATABASE_URL overrides the database)
 */
import { defineConfig, devices } from "@playwright/test";

const WEB = "http://127.0.0.1:3000";
const CI = !!process.env.CI;

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false, // the journeys build on each other (one student, one staff account)
  workers: 1,
  retries: CI ? 1 : 0,
  reporter: CI ? [["list"], ["html", { open: "never" }]] : "list",
  outputDir: "test-results",
  use: {
    baseURL: WEB,
    locale: "fa-IR",
    viewport: { width: 1366, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  globalSetup: "./e2e/global-setup.ts",
  globalTeardown: "./e2e/global-teardown.ts",
  webServer: {
    // the bundle served by Vite's preview server (proxies /api → :4000 like nginx does). Built
    // in the dedicated "e2e" mode: exactly the production pipeline, plus the fake-gateway page
    // the journeys need (PAYMENT_PROVIDER=fake) — a real production build never carries it.
    command:
      "npx vite build --mode e2e --logLevel silent && npx vite preview --host 127.0.0.1 --port 3000 --strictPort",
    url: WEB,
    reuseExistingServer: false,
    stdout: "ignore",
    stderr: "pipe",
    timeout: 120_000,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
