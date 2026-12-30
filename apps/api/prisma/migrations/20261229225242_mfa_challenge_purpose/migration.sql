-- CreateEnum
CREATE TYPE "MfaPurpose" AS ENUM ('LOGIN', 'ENROLL');

-- AlterTable
ALTER TABLE "mfa_challenges" ADD COLUMN     "purpose" "MfaPurpose" NOT NULL DEFAULT 'LOGIN';
