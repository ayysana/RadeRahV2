-- Content update (2026-12-31): automotive course topics, contact e-mail, extra reference branches
-- Additive only: one new table, two new optional reference rows, one settings value. No column is
-- changed or dropped and no existing row is overwritten.

-- 1. auto_topics — the «دوره‌های تخصصی خودرو» topics, managed from the admin panel. Until a topic is
--    linked to a course it is shown as «به‌زودی»; deleting the course only unlinks the topic.
CREATE TABLE "auto_topics" (
    "id" VARCHAR(40) NOT NULL,
    "title" VARCHAR(80) NOT NULL,
    "desc" VARCHAR(400) NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "courseId" VARCHAR(60),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auto_topics_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "auto_topics_sortOrder_idx" ON "auto_topics"("sortOrder");
ALTER TABLE "auto_topics" ADD CONSTRAINT "auto_topics_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 2. contact e-mail: the platform's support address replaces the old default — but only where the
--    operator never changed it (a customised value is left exactly as it is).
UPDATE "system_settings"
SET "value" = '"support@raderah.ir"'::jsonb, "updatedAt" = NOW()
WHERE "key" = 'site.contactEmail' AND "value" = '"hello@raderah.ir"'::jsonb;

-- 3. «سایر حوزه‌های مرتبط» under Electrical and Computer Engineering (same natural keys and order
--    as the reference seed; a row that already exists is left alone, a missing major is skipped).
INSERT INTO "categories" ("id", "majorId", "slug", "title", "desc", "sortOrder", "isActive")
SELECT 'elec.misc', 'elec', 'misc', 'سایر حوزه‌های مرتبط', 'شاخه‌های تخصصی دیگر مهندسی برق که به‌تدریج فعال می‌شوند.', 50, true
WHERE EXISTS (SELECT 1 FROM "majors" WHERE "id" = 'elec')
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "categories" ("id", "majorId", "slug", "title", "desc", "sortOrder", "isActive")
SELECT 'comp.misc', 'comp', 'misc', 'سایر حوزه‌های مرتبط', 'شاخه‌های تخصصی دیگر مهندسی کامپیوتر که به‌تدریج فعال می‌شوند.', 50, true
WHERE EXISTS (SELECT 1 FROM "majors" WHERE "id" = 'comp')
ON CONFLICT ("id") DO NOTHING;
