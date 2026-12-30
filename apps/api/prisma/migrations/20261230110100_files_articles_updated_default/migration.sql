-- updated_at defaults to match @default(now()) on files/articles
ALTER TABLE "files"    ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "articles" ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP;
