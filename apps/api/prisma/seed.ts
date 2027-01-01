/**
 * Database seed — `npm run db:seed` (prisma db seed).
 *
 * Modes
 *  - development (default): reference content + settings defaults (+ demo accounts, see README/docs)
 *  - production (SEED_MODE=production): reference content and settings defaults ONLY — never demo users.
 *
 * The script is idempotent (upsert by natural key) so it is safe to re-run; it refuses demo data in production.
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.js";
import { storageEnvSchema } from "../src/config/env.js";
import { SettingsService } from "../src/settings/settings.service.js";
import { StorageService } from "../src/storage/storage.service.js";
import { seedReferenceContent, seedReferenceFiles, seedDemoContent } from "./seed/content.js";

const mode = (
  process.env.SEED_MODE ?? (process.env.NODE_ENV === "production" ? "production" : "development")
).toLowerCase();
if (mode !== "development" && mode !== "production") {
  throw new Error(`Unknown SEED_MODE "${mode}" (expected development | production)`);
}
if (process.env.NODE_ENV === "production" && mode !== "production") {
  throw new Error("Refusing to seed demo data: NODE_ENV=production requires SEED_MODE=production");
}
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL, max: 2 }),
});

async function main(): Promise<void> {
  const settings = new SettingsService(prisma as never);
  const created = await settings.ensureDefaults("seed");
  console.log(`settings: ${created} inserted, rest already present`);

  const reference = await seedReferenceContent(prisma);
  console.log("reference content:", reference);

  // the four real educational packages: rows in the database + bytes in the configured object storage
  // (s3 in production, the local directory driver on a laptop; skipped with the in-memory driver)
  const storage = new StorageService({ env: storageEnvSchema.parse(process.env) } as never);
  const files = await seedReferenceFiles(prisma, storage);
  console.log("reference files:", files);

  if (mode === "development") {
    const demo = await seedDemoContent(prisma);
    console.log("demo data:", demo);
  }
  console.log(`seed completed in "${mode}" mode`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
