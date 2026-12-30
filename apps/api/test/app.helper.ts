import { type NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import { AppModule } from "../src/app.module.js";
import { configureHttp } from "../src/app.setup.js";
import { AppConfigService } from "../src/config/index.js";
import { PrismaService } from "../src/prisma/index.js";

process.env.NODE_ENV ??= "test";
process.env.LOG_LEVEL = "fatal";

/** Boots the real module graph (real database) with the production HTTP pipeline. Caller must `close()`. */
export async function createTestApp(): Promise<NestExpressApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureHttp(app, app.get(AppConfigService));
  await app.init();
  return app;
}

export type TestApp = NestExpressApplication & { prisma: PrismaService };

/** App + Prisma client + a clean database (every table truncated) for isolated integration tests. */
export async function createTestAppWithDb(): Promise<TestApp> {
  const app = await createTestApp();
  const prisma = app.get(PrismaService);
  await resetDb(prisma);
  return Object.assign(app, { prisma });
}

export const resetDb = async (prisma: PrismaService): Promise<void> => {
  // TRUNCATE … CASCADE (tables only; the migration history table is never touched).
  // audit_logs and wallet_transactions are append-only at the database level (triggers raise on
  // UPDATE/DELETE/TRUNCATE); the deliberate switch is the session-local maintenance flag, set in
  // the SAME statement batch as the truncate so it rides the same pooled connection.
  const rows = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (rows.length) {
    const names = rows.map((r) => `"${r.tablename}"`).join(", ");
    await prisma.$executeRawUnsafe(
      `BEGIN; SET LOCAL raderah.allow_maintenance = 'on'; TRUNCATE TABLE ${names} RESTART IDENTITY CASCADE; COMMIT;`,
    );
  }
};
