-- CreateTable: learning files library and engineering-magazine articles

-- CreateEnum
CREATE TYPE "FileVisibility" AS ENUM ('PUBLIC', 'RESTRICTED');

-- CreateTable
CREATE TABLE "files" (
    "id" VARCHAR(26) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" VARCHAR(600) NOT NULL,
    "category" VARCHAR(60) NOT NULL,
    "format" VARCHAR(20) NOT NULL,
    "fileName" VARCHAR(255) NOT NULL,
    "mimeType" VARCHAR(120) NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" CHAR(64),
    "storageKey" VARCHAR(400),
    "externalUrl" VARCHAR(600),
    "visibility" "FileVisibility" NOT NULL DEFAULT 'PUBLIC',
    "courseId" VARCHAR(60),
    "downloadCount" INTEGER NOT NULL DEFAULT 0,
    "createdBy" VARCHAR(26),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "articles" (
    "id" VARCHAR(80) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "intro" VARCHAR(1000) NOT NULL,
    "body" TEXT NOT NULL,
    "category" VARCHAR(60) NOT NULL,
    "kicker" VARCHAR(160),
    "cover" VARCHAR(400),
    "coverSmall" VARCHAR(400),
    "coverAlt" VARCHAR(300),
    "coverCaption" VARCHAR(400),
    "author" VARCHAR(120),
    "authorRole" VARCHAR(120),
    "publishedAt" TIMESTAMP(3),
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "widget" VARCHAR(20),
    "schematic" VARCHAR(20),
    "relatedId" VARCHAR(80),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "status" "ContentStatus" NOT NULL DEFAULT 'DRAFT',
    "viewCount" INTEGER NOT NULL DEFAULT 0,
    "createdBy" VARCHAR(26),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "articles_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "files_category_createdAt_idx" ON "files"("category", "createdAt");

-- CreateIndex
CREATE INDEX "articles_status_sortOrder_idx" ON "articles"("status", "sortOrder");

-- CreateIndex
CREATE INDEX "articles_category_idx" ON "articles"("category");

-- integrity (hand-written, invisible to prisma migrate diff)
ALTER TABLE "files" ADD CONSTRAINT "files_size_non_negative" CHECK ("sizeBytes" >= 0);
ALTER TABLE "articles" ADD CONSTRAINT "articles_body_length" CHECK (char_length("body") BETWEEN 20 AND 200000);
