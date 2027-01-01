/**
 * E2E global setup: one dedicated database, the real API with development providers, and the first
 * staff invitation. Codes and links are captured from what the console providers print, so the
 * journeys run exactly what a developer runs locally — nothing inside the app is replaced.
 *
 * Layout written for the tests (git-ignored): e2e/.setup/{api.log,state.json}
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import pg from "pg";
import { Redis } from "ioredis";

const ROOT = process.cwd();
const SETUP_DIR = `${ROOT}/e2e/.setup`;
const API_LOG = `${SETUP_DIR}/api.log`;
const API_URL = "http://127.0.0.1:4000";
const STAFF_EMAIL = "owner@raderah.test";
const CHEAP_COURSE = "car-electrical-system";
const CHEAP_PRICE = 20_000;

/** the tracked non-secret test environment, overridden for this run */
function buildEnv(): NodeJS.ProcessEnv {
  const base: Record<string, string> = {};
  for (const line of readFileSync(`${ROOT}/apps/api/.env.test`, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m) base[m[1]!] = m[2]!.replace(/^"(.*)"$/, "$1");
  }
  const e2eDb =
    process.env.E2E_DATABASE_URL ?? "postgresql://raderah:raderah_local_only@127.0.0.1:5432/raderah_e2e";
  return {
    ...base,
    ...process.env, // CI service credentials (e.g. a different Redis) win over the file
    NODE_ENV: "test",
    PORT: "4000",
    HOST: "127.0.0.1",
    DATABASE_URL: e2eDb,
    PUBLIC_WEB_URL: "http://127.0.0.1:3000",
    CORS_ORIGINS: "http://127.0.0.1:3000",
    SMS_PROVIDER: "console",
    MAIL_PROVIDER: "console",
    SPOTPLAYER_PROVIDER: "mock",
    // the local directory driver (a git-ignored e2e/.setup/storage) lets the setup seed the four reference
    // packages the way a laptop does — the content journey downloads them through the real API
    STORAGE_DRIVER: "local",
    STORAGE_LOCAL_DIR: `${SETUP_DIR}/storage`,
    PAYMENT_PROVIDER: "fake",
    PAYMENT_SANDBOX: "true",
    LOG_LEVEL: "warn",
  };
}

async function ensureDatabase(url: string): Promise<void> {
  const admin = new URL(url);
  const name = admin.pathname.replace(/^\//, "") || "raderah_e2e";
  admin.pathname = "/postgres";
  const client = new pg.Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    const found = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
    if (found.rowCount === 0) await client.query(`CREATE DATABASE "${name}"`);
  } finally {
    await client.end();
  }
}

async function startApi(env: NodeJS.ProcessEnv): Promise<ChildProcess> {
  rmSync(API_LOG, { force: true });
  const log = openSync(API_LOG, "a");
  const child = spawn("node", [`${ROOT}/apps/api/dist/src/main.js`], {
    cwd: `${ROOT}/apps/api`,
    env,
    stdio: ["ignore", log, log],
  });
  for (let i = 0; i < 150; i++) {
    if (child.exitCode !== null)
      throw new Error(`API exited early with code ${child.exitCode} — see ${API_LOG}`);
    try {
      const res = await fetch(`${API_URL}/api/v1/health`);
      if (res.ok) return child;
    } catch {
      /* not yet */
    }
    await sleep(200);
  }
  child.kill();
  throw new Error(`API did not become healthy — see ${API_LOG}`);
}

export default async function globalSetup(): Promise<void> {
  if (!existsSync(`${ROOT}/apps/api/dist/src/main.js`))
    throw new Error("API is not built: run `npm run build -w @raderah/api` first");
  mkdirSync(SETUP_DIR, { recursive: true });
  const env = buildEnv();
  // the compiled API modules validate the environment when they are imported (config module)
  Object.assign(process.env, env);

  await ensureDatabase(env.DATABASE_URL!);
  const options = { cwd: `${ROOT}/apps/api`, env, stdio: "pipe" as const };
  execFileSync("npx", ["prisma", "migrate", "deploy"], options);

  // compiled API modules (no declaration files): the shape used here is spelled out below
  // @ts-expect-error — built JavaScript, typed locally
  const { PrismaService } = await import("../apps/api/dist/src/prisma/index.js");
  // only what this setup needs from the client
  const prisma = new PrismaService({
    databaseUrl: env.DATABASE_URL,
    databasePoolMax: 2,
    statementTimeoutMs: 10_000,
  } as never) as unknown as {
    $queryRaw<T>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T>;
    $executeRawUnsafe(sql: string): Promise<number>;
    course: { update(args: unknown): Promise<unknown> };
    $disconnect(): Promise<void>;
  };
  try {
    const rows = await prisma.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    if (rows.length)
      await prisma.$executeRawUnsafe(
        `BEGIN; SET LOCAL raderah.allow_maintenance = 'on'; TRUNCATE TABLE ${rows.map((r) => `"${r.tablename}"`).join(", ")} RESTART IDENTITY CASCADE; COMMIT;`,
      );
    // @ts-expect-error — built JavaScript, typed locally
    const seedModule = await import("../apps/api/dist/prisma/seed/content.js");
    const { seedReferenceContent, seedReferenceFiles } = seedModule as {
      seedReferenceContent(p: unknown): Promise<unknown>;
      seedReferenceFiles(p: unknown, s: unknown): Promise<Record<string, number>>;
    };
    await seedReferenceContent(prisma);
    // the four reference educational packages: rows + bytes in the local storage the API will serve
    // @ts-expect-error — built JavaScript, typed locally
    const storageModule = await import("../apps/api/dist/src/storage/index.js");
    const storage = new storageModule.StorageService({
      env: {
        STORAGE_DRIVER: "local",
        STORAGE_LOCAL_DIR: env.STORAGE_LOCAL_DIR,
        S3_BUCKET: "",
        S3_REGION: "raderah",
      },
    } as never);
    await seedReferenceFiles(prisma as never, storage);
    // a course the welcome bonus can afford: the purchase journey runs on real wallet money
    await prisma.course.update({ where: { id: CHEAP_COURSE }, data: { price: CHEAP_PRICE } });
  } finally {
    await prisma.$disconnect();
  }

  // rate-limit windows from earlier runs must not block the journeys. Only the API's own keys are
  // touched: the rate limiter namespaces them (`raderah:rl:*`); everything else in the database stays.
  // @ts-expect-error — built JavaScript, typed locally
  const { RATE_LIMIT_KEY_PREFIX } = (await import("../apps/api/dist/src/ratelimit/index.js")) as {
    RATE_LIMIT_KEY_PREFIX: string;
  };
  const redis = new Redis(env.REDIS_URL!);
  for (let cursor = "0"; ;) {
    const [next, keys] = await redis.scan(cursor, "MATCH", `${RATE_LIMIT_KEY_PREFIX}rl:*`, "COUNT", "1000");
    if (keys.length) await redis.del(...keys);
    cursor = next;
    if (cursor === "0") break;
  }
  await redis.quit();

  // the first staff account can only come from an invitation (no default password anywhere)
  const invited = execFileSync(
    "node",
    [
      `${ROOT}/apps/api/dist/scripts/create-invitation.js`,
      "--email",
      STAFF_EMAIL,
      "--name",
      "مدیر ارشد آزمایشی",
      "--role",
      "SUPER_ADMIN",
    ],
    { cwd: `${ROOT}/apps/api`, env, stdio: "pipe" },
  ).toString();
  const inviteUrl = invited
    .split("\n")
    .map((l) => l.trim())
    .find((l) => /^http/.test(l));
  if (!inviteUrl) throw new Error(`no invitation link printed:\n${invited}`);

  const api = await startApi(env);
  writeFileSync(
    `${SETUP_DIR}/state.json`,
    JSON.stringify(
      {
        apiPid: api.pid,
        inviteUrl,
        staffEmail: STAFF_EMAIL,
        course: CHEAP_COURSE,
        price: CHEAP_PRICE,
        apiLog: API_LOG,
      },
      null,
      2,
    ),
  );
  appendFileSync(API_LOG, `\n[e2e] api pid ${api.pid}, invitation ${inviteUrl}\n`);
}
