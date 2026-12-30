-- updated_at default to match @default(now()) on SpotLicence.updatedAt
ALTER TABLE "spot_licences" ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP;
