-- progress presence accounting: accumulated seconds between consecutive reports + last report time
ALTER TABLE "course_item_progress" ADD COLUMN     "accumulatedSec" INTEGER NOT NULL DEFAULT 0,
                                      ADD COLUMN     "lastReportAt" TIMESTAMP(3);
