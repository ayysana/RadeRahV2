/**
 * Per-worker service isolation for the API test suites (setupFiles — runs in every Jest worker
 * before its first test file is imported).
 *
 * Why: `test/app.helper.ts` boots the real application and `createTestAppWithDb` gives every
 * suite a clean database by truncating every table. That is safe between the suites of one
 * worker (they run sequentially) — but Jest runs several workers in parallel (CI: 2), and two
 * workers sharing one PostgreSQL database truncate and reseed each other's rows mid-test:
 * unique-constraint violations, deadlocks, and rate-limit counters from another suite leaking
 * through Redis. This was invisible while the API-tests job never reached its test step; the
 * first run that did (52744682156) failed 53 tests in 6 suites.
 *
 * What: each worker gets
 *   - its own PostgreSQL database `<template>_w<workerId>`, cloned from the already-migrated
 *     template named by DATABASE_URL (the CI job migrates it before the tests), recreated when
 *     its migrations no longer match the template's;
 *   - its own Redis logical database (index 2 + workerId − 1 …), flushed before each test file.
 * `DATABASE_URL` and `REDIS_URL` are rewritten in this worker's environment; nothing else
 * changes — every test still runs against the real PostgreSQL, the real Redis and the real
 * application graph. Outside Jest (no JEST_WORKER_ID) or with a non-PostgreSQL URL nothing is
 * rewritten, exactly like before.
 */
import { Client } from "pg";
import { Redis } from "ioredis";

const workerId = Number(process.env.JEST_WORKER_ID ?? 0) || 1;

const postgresUrl = process.env.DATABASE_URL ?? "";
const isPostgres = /^postgresql:\/\//.test(postgresUrl);

/** Splits a postgresql:// URL into its parts without assuming a driver (pg's URL parser is enough). */
function splitUrl(url: string): { database: string; joined: string } {
  const at = url.lastIndexOf("/");
  return { database: url.slice(at + 1), joined: `${url.slice(0, at)}/` };
}

/** Quotes a PostgreSQL identifier (database names here are simple, but never trust a string). */
function ident(name: string): string {
  return '"' + name.replace(/"/g, '""') + '"';
}

/** The migration history of a database (empty when the database does not exist). */
async function appliedMigrations(connectTo: string): Promise<string[]> {
  const client = new Client({ connectionString: connectTo });
  await client.connect();
  try {
    const { rows } = await client.query<{ migration_name: string }>(
      "SELECT migration_name FROM _prisma_migrations ORDER BY migration_name",
    );
    return rows.map((r) => r.migration_name);
  } finally {
    await client.end();
  }
}

async function isolatePostgres(): Promise<void> {
  const { database, joined } = splitUrl(postgresUrl);
  const workerDatabase = `${database}_w${workerId}`;
  const maintenance = new Client({ connectionString: joined + "postgres" });
  await maintenance.connect();
  try {
    let templateMigrations: string[] = [];
    try {
      templateMigrations = await appliedMigrations(joined + database);
    } catch {
      // The template was never migrated (unit-only context?) — clone it empty, the suites will
      // still truncate their tables.
    }
    const { rows } = await maintenance.query<{ exists: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = $1) AS exists",
      [workerDatabase],
    );
    if (rows[0]?.exists) {
      let workerMigrations: string[] = [];
      try {
        workerMigrations = await appliedMigrations(joined + workerDatabase);
      } catch {
        // No migration table in the worker database → recreate it below.
      }
      if (
        templateMigrations.length === 0 ||
        (workerMigrations.length === templateMigrations.length &&
          workerMigrations.every((m, i) => m === templateMigrations[i]))
      ) {
        process.env.DATABASE_URL = joined + workerDatabase;
        return; // up to date — the suites truncate their own rows
      }
      await maintenance.query(`DROP DATABASE ${ident(workerDatabase)}`);
    }
    // A fresh copy of the migrated template: instant, and every suite starts from its
    // own truncate anyway. (Template copies require no other connection to the template.)
    await maintenance.query(`CREATE DATABASE ${ident(workerDatabase)} TEMPLATE ${ident(database)}`);
  } finally {
    await maintenance.end();
  }
  process.env.DATABASE_URL = joined + workerDatabase;
}

async function isolateRedis(): Promise<void> {
  const url = process.env.REDIS_URL ?? "";
  if (!/^redis:\/\//.test(url)) return;
  // indexes 0 and 1 are used by other contexts (the e2e stack and the .env.test default);
  // worker 1 → db 2, worker 2 → db 3, … (up to 15, i.e. 14 parallel workers)
  const index = Math.min(2 + workerId - 1, 15);
  const withoutIndex = url.replace(/\/\d+$/, "");
  const rewritten = `${withoutIndex}/${index}`;
  const redis = new Redis(rewritten, { lazyConnect: true, maxRetriesPerRequest: 1 });
  try {
    await redis.connect();
    await redis.flushdb();
  } catch {
    // A worker without its Redis instance is the same situation as before isolation: the suites
    // that require it fail with their own message, nothing is masked here.
  } finally {
    redis.disconnect();
  }
  process.env.REDIS_URL = rewritten;
}

if (isPostgres && process.env.JEST_WORKER_ID) {
  const workerPromise = (async () => {
    await isolatePostgres();
    await isolateRedis();
  })();
  // setupFiles may be loaded as CommonJS by Jest's runner; a top-level await would be a syntax
  // error there, and tests must never start before isolation finished.
  await workerPromise;
}

export {}; // a module, not a script
