-- CreateTable: SpotPlayer licences (one per enrolment) + first-open timestamp of item progress

-- CreateEnum
CREATE TYPE "SpotLicenceStatus" AS ENUM ('PENDING', 'ACTIVE', 'FAILED', 'REVOKED');

-- CreateTable
CREATE TABLE "spot_licences" (
    "id" VARCHAR(26) NOT NULL,
    "userId" VARCHAR(26) NOT NULL,
    "courseId" VARCHAR(60) NOT NULL,
    "enrollmentId" VARCHAR(26) NOT NULL,
    "status" "SpotLicenceStatus" NOT NULL DEFAULT 'PENDING',
    "remoteId" VARCHAR(60),
    "keyEnc" TEXT,
    "url" VARCHAR(400),
    "payload" VARCHAR(100) NOT NULL,
    "lastError" VARCHAR(200),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "issuedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "spot_licences_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "spot_licences_userId_courseId_enrollmentId_key" ON "spot_licences"("userId", "courseId", "enrollmentId");

-- CreateIndex
CREATE INDEX "spot_licences_status_idx" ON "spot_licences"("status");

-- CreateIndex
CREATE INDEX "spot_licences_courseId_idx" ON "spot_licences"("courseId");

-- CreateIndex
CREATE INDEX "spot_licences_userId_idx" ON "spot_licences"("userId");

-- AddForeignKey
ALTER TABLE "spot_licences" ADD CONSTRAINT "spot_licences_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "spot_licences" ADD CONSTRAINT "spot_licences_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "spot_licences" ADD CONSTRAINT "spot_licences_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "enrollments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "course_item_progress" ADD COLUMN "openedAt" TIMESTAMP(3);
