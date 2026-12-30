-- ---------- قیدهای صحت (خارج از مدل Prisma) — Phase 2 ----------
-- ثبت‌نام، پیشرفت و نظرات هرگز خارج از این بازه‌ها ذخیره نمی‌شوند.

ALTER TABLE "reviews" ADD CONSTRAINT "reviews_rating_range" CHECK ("rating" BETWEEN 1 AND 5);
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_comment_length" CHECK (char_length("comment") BETWEEN 1 AND 1000);
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_progress_range" CHECK ("progressPct" BETWEEN 0 AND 100);
ALTER TABLE "courses" ADD CONSTRAINT "courses_price_non_negative" CHECK ("price" >= 0);
ALTER TABLE "course_items" ADD CONSTRAINT "course_items_duration_non_negative" CHECK ("durationSec" >= 0);
ALTER TABLE "course_item_progress" ADD CONSTRAINT "course_item_progress_non_negative" CHECK ("positionSec" >= 0 AND "maxPositionSec" >= "positionSec");
