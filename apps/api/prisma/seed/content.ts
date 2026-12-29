/**
 * Reference content = approved public content of the platform (majors/categories, the two active
 * courses, the published articles). It is inserted in every environment, always by natural key,
 * so the published design never depends on hand-entered data.
 * Demo content = development-only sample accounts/transactions (never in production, never staff).
 */
import { FieldCipher } from "../../src/crypto/field-cipher.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

export async function seedReferenceContent(prisma: PrismaClient): Promise<Record<string, number>> {
  void prisma;
  return {}; // populated from Phase 2 (courses/categories) and Phase 4 (articles)
}

/**
 * Development-only demo data. One student account with a known phone (OTP codes are printed by the
 * console SMS provider). Staff accounts are NEVER seeded: the first admin is created with
 * `npm run admin:invite` (invitation link) — see docs/deployment.md.
 */
export async function seedDemoContent(prisma: PrismaClient): Promise<Record<string, number>> {
  if (!process.env.FIELD_ENCRYPTION_KEY)
    throw new Error("FIELD_ENCRYPTION_KEY is required to seed demo accounts");
  const cipher = new FieldCipher(process.env.FIELD_ENCRYPTION_KEY);
  const demoPhone = cipher.encrypt("+989120000001");
  await prisma.user.upsert({
    where: { phone: demoPhone },
    update: {},
    create: { phone: demoPhone, fullName: "دانش‌آموز نمونه" },
  });
  return { demoStudents: 1 };
}
