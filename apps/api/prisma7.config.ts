// Prisma CLI configuration (Prisma 7+). Environment comes from `.env` in this package directory;
// a variable already set in the process environment takes precedence.
import "dotenv/config";
import { defineConfig } from "prisma/config";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set (apps/api/.env or environment)");

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: { url },
});
