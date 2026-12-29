import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
/**
 * Migration integrity: an EMPTY database is migrated with `prisma migrate deploy`, the result must
 * be reported "up to date" and must not drift from schema.prisma (`migrate diff --exit-code`).
 * Requires CREATEDB privilege for the test database user (CI and local dev have it).
 */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import pg from "pg";

const adminUrl = new URL(process.env.DATABASE_URL ?? "");
if (!/^postgres(ql)?:$/.test(adminUrl.protocol))
  throw new Error("DATABASE_URL must be a postgresql:// URL for migration tests");

const require = createRequire(import.meta.url);
const prismaCli = require.resolve("prisma/build/index.js") as string;
const cwd = fileURLToPath(new URL("..", import.meta.url));

/** Runs the Prisma CLI against `env`; fails the test with the full CLI output when it exits non-zero. */
const cli = (args: string[], env: NodeJS.ProcessEnv, expectStatus = 0) => {
  const r = spawnSync(process.execPath, [prismaCli, ...args], {
    cwd,
    env: { ...env, PRISMA_HIDE_UPDATE_MESSAGE: "1" },
    encoding: "utf8",
  });
  if (r.status !== expectStatus) {
    throw new Error(
      `prisma ${args.join(" ")} exited ${r.status} (expected ${expectStatus}):\n${r.stderr}\n${r.stdout}`,
    );
  }
  return r.stdout + r.stderr;
};

describe("migrations (integration, empty PostgreSQL database)", () => {
  const name = `raderah_migtest_${randomBytes(4).toString("hex")}`;
  const targetUrl = new URL(adminUrl);
  targetUrl.pathname = `/${name}`;
  let admin: pg.Client;

  beforeAll(async () => {
    adminUrl.pathname = "/postgres";
    admin = new pg.Client({ connectionString: adminUrl.toString() });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${name}"`);
  });

  afterAll(async () => {
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await admin.end();
    }
  });

  it("migrate deploy from empty → status up to date → second deploy is a no-op → no drift", () => {
    const env = { ...process.env, DATABASE_URL: targetUrl.toString() };
    expect(cli(["migrate", "deploy"], env)).toMatch(/migration(s)? (have|has) been (successfully )?applied/);
    expect(cli(["migrate", "status"], env)).toMatch(/Database schema is up to date/);
    expect(cli(["migrate", "deploy"], env)).toMatch(/No pending migrations/);
    expect(
      cli(
        ["migrate", "diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--exit-code"],
        env,
      ),
    ).toMatch(/No difference detected/);
  });

  it("created tables match the schema models and the migration history matches the repo", async () => {
    const target = new pg.Client({ connectionString: targetUrl.toString() });
    await target.connect();
    const { rows } = await target.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name <> '_prisma_migrations' ORDER BY 1`,
    );
    // every model in schema.prisma is @@map-ped to a snake_case table name → compare both directions
    const expectedTables = [
      ...readFileSync(new URL("../prisma/schema.prisma", import.meta.url), "utf8").matchAll(
        /@@map\("([a-z0-9_]+)"\)/g,
      ),
    ].map((m) => m[1]);
    expect(expectedTables.length).toBeGreaterThan(0);
    expect(rows.map((r: { table_name: string }) => r.table_name)).toEqual(expectedTables.sort());

    // every committed migration folder is recorded as applied, in order
    const applied = await target.query(
      `SELECT migration_name, finished_at IS NOT NULL AS done FROM _prisma_migrations ORDER BY 1`,
    );
    const committed = readdirSync(new URL("../prisma/migrations", import.meta.url))
      .filter((n) => /^\d+_/.test(n))
      .sort();
    expect(applied.rows.map((r: { migration_name: string }) => r.migration_name)).toEqual(committed);
    expect(applied.rows.every((r: { done: boolean }) => r.done)).toBe(true);
    await target.end();
  });
});
