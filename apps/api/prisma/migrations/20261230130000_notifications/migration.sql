-- Phase 7: in-app notifications, mail delivery log, contact-message inbox

-- CreateEnum
CREATE TYPE "NotificationKind" AS ENUM ('PAYMENT_PAID', 'ORDER_DELIVERED', 'REVIEW_DECIDED', 'REFUND', 'WELCOME_BONUS', 'ADMIN');

-- CreateEnum
CREATE TYPE "MailStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- CreateEnum
CREATE TYPE "ContactStatus" AS ENUM ('NEW', 'READ', 'ARCHIVED');

-- CreateTable
CREATE TABLE "notifications" (
    "id" VARCHAR(26) NOT NULL,
    "userId" VARCHAR(26) NOT NULL,
    "kind" "NotificationKind" NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "body" VARCHAR(1000) NOT NULL,
    "link" VARCHAR(300),
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "notifications_text_check" CHECK (length("title") > 0 AND length("body") > 0)
);

-- CreateIndex
CREATE INDEX "notifications_userId_readAt_createdAt_idx" ON "notifications"("userId", "readAt", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "mail_log" (
    "id" VARCHAR(26) NOT NULL,
    "notificationId" VARCHAR(26),
    "userId" VARCHAR(26) NOT NULL,
    "toEnc" VARCHAR(600) NOT NULL,
    "subject" VARCHAR(200) NOT NULL,
    "status" "MailStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" VARCHAR(200),
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mail_log_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mail_log_attempts_check" CHECK ("attempts" >= 0),
    -- SENT only with a timestamp; FAILED needs a reason
    CONSTRAINT "mail_log_status_check" CHECK (
        ("status" <> 'SENT' OR "sentAt" IS NOT NULL)
        AND ("status" <> 'FAILED' OR "error" IS NOT NULL)
    )
);

-- CreateIndex
CREATE INDEX "mail_log_status_createdAt_idx" ON "mail_log"("status", "createdAt");

-- AddForeignKey (notification may be gone: keep the log row)
ALTER TABLE "mail_log" ADD CONSTRAINT "mail_log_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "notifications"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "contact_messages" (
    "id" VARCHAR(26) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "emailEnc" VARCHAR(600),
    "phoneEnc" VARCHAR(400),
    "subject" VARCHAR(160) NOT NULL,
    "body" VARCHAR(4000) NOT NULL,
    "status" "ContactStatus" NOT NULL DEFAULT 'NEW',
    "readAt" TIMESTAMP(3),
    "ip" VARCHAR(64),
    "userAgent" VARCHAR(300),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contact_messages_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "contact_messages_contact_check" CHECK ("emailEnc" IS NOT NULL OR "phoneEnc" IS NOT NULL),
    CONSTRAINT "contact_messages_body_check" CHECK (length("body") BETWEEN 10 AND 4000)
);

-- CreateIndex
CREATE INDEX "contact_messages_status_createdAt_idx" ON "contact_messages"("status", "createdAt" DESC);
