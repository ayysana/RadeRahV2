/**
 * Reference content = approved public content of the platform (majors/categories, the two active
 * courses, the published articles). It is inserted in every environment, always by natural key,
 * so the published design never depends on hand-entered data.
 * Demo content = development-only sample accounts/transactions (Phase 1+).
 */
import type { PrismaClient } from "../../src/generated/prisma/client.js";

export async function seedReferenceContent(prisma: PrismaClient): Promise<Record<string, number>> {
  void prisma;
  return {}; // populated from Phase 2 (courses/categories) and Phase 4 (articles)
}

export async function seedDemoContent(prisma: PrismaClient): Promise<Record<string, number>> {
  void prisma;
  return {}; // populated from Phase 1 (demo student & staff accounts)
}
