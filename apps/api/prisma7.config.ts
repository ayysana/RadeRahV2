// Prisma CLI configuration (Prisma 7+). Environment comes from `.env` in this package directory;
// a variable already set in the process environment takes precedence.
import "dotenv/config";
import { defineConfig } from "prisma/config";

const url = process.env.DATABASE_URL;

// `datasource` is only needed by commands that connect (migrate, seed, db pull). It used to be required
// at import time, which made `prisma generate` fail in Docker builds and CI, where no database URL exists
// yet — the generated client needs only the schema. Commands that do connect report the missing URL
// themselves ("No datasource URL found"), and the API refuses to boot without it (config/env.ts).
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  ...(url ? { datasource: { url } } : {}),
});
