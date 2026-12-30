-- Phase 5: wallet ledger, orders, gateway payments and invoices

-- CreateEnum
CREATE TYPE "WalletTxnKind" AS ENUM ('WELCOME_BONUS', 'TOPUP', 'PURCHASE', 'REFUND', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('PENDING', 'PAID', 'CANCELLED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "PaymentGateway" AS ENUM ('ZARINPAL', 'IDPAY');

-- CreateEnum
CREATE TYPE "PaymentPurpose" AS ENUM ('WALLET_TOPUP', 'ORDER');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'PAID', 'FAILED');

-- CreateEnum
CREATE TYPE "InvoiceKind" AS ENUM ('PURCHASE', 'TOPUP');

-- CreateTable
CREATE TABLE "wallets" (
    "id" VARCHAR(26) NOT NULL,
    "userId" VARCHAR(26) NOT NULL,
    "balanceToman" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wallets_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "wallets_balance_non_negative" CHECK ("balanceToman" >= 0)
);

-- CreateIndex
CREATE UNIQUE INDEX "wallets_userId_key" ON "wallets"("userId");

-- AddForeignKey
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "wallet_transactions" (
    "id" VARCHAR(26) NOT NULL,
    "walletId" VARCHAR(26) NOT NULL,
    "userId" VARCHAR(26) NOT NULL,
    "kind" "WalletTxnKind" NOT NULL,
    "amountToman" INTEGER NOT NULL,
    "balanceAfterToman" INTEGER NOT NULL,
    "orderId" VARCHAR(26),
    "paymentId" VARCHAR(26),
    "description" VARCHAR(200) NOT NULL DEFAULT '',
    "createdBy" VARCHAR(26),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wallet_transactions_pkey" PRIMARY KEY ("id"),
    -- credits are positive, debits negative; the running balance never goes below zero
    CONSTRAINT "wallet_transactions_sign" CHECK (
        "amountToman" <> 0
        AND "balanceAfterToman" >= 0
        AND (
            ("kind" IN ('WELCOME_BONUS', 'TOPUP', 'REFUND') AND "amountToman" > 0)
            OR ("kind" = 'PURCHASE' AND "amountToman" < 0)
            OR "kind" = 'ADJUSTMENT'
        )
    )
);

-- CreateIndex
CREATE INDEX "wallet_transactions_walletId_createdAt_idx" ON "wallet_transactions"("walletId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "wallet_transactions_userId_kind_idx" ON "wallet_transactions"("userId", "kind");

-- the welcome bonus is granted exactly once per account
CREATE UNIQUE INDEX "wallet_transactions_welcome_bonus_once" ON "wallet_transactions"("userId") WHERE "kind" = 'WELCOME_BONUS';

-- AddForeignKey
ALTER TABLE "wallet_transactions" ADD CONSTRAINT "wallet_transactions_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "wallets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallet_transactions" ADD CONSTRAINT "wallet_transactions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "orders" (
    "id" VARCHAR(26) NOT NULL,
    "userId" VARCHAR(26) NOT NULL,
    "status" "OrderStatus" NOT NULL DEFAULT 'PENDING',
    "totalToman" INTEGER NOT NULL,
    "items" JSONB NOT NULL,
    "paidWith" VARCHAR(20),
    "paidAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "orders_items_check" CHECK (
        "totalToman" > 0
        AND jsonb_typeof("items") = 'array'
        AND "items" <> '[]'::jsonb
        AND (("status" = 'PENDING' OR "status" = 'CANCELLED') OR "paidWith" IS NOT NULL)
    )
);

-- CreateIndex
CREATE INDEX "orders_userId_createdAt_idx" ON "orders"("userId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "orders_status_expiresAt_idx" ON "orders"("status", "expiresAt");

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "payments" (
    "id" VARCHAR(26) NOT NULL,
    "userId" VARCHAR(26) NOT NULL,
    "purpose" "PaymentPurpose" NOT NULL,
    "orderId" VARCHAR(26),
    "amountToman" INTEGER NOT NULL,
    "gateway" "PaymentGateway" NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "authority" VARCHAR(120),
    "gatewayOrderId" VARCHAR(50) NOT NULL,
    "reference" VARCHAR(120),
    "description" VARCHAR(255) NOT NULL DEFAULT '',
    "failureReason" VARCHAR(200),
    "initiatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paidAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payments_amount_check" CHECK ("amountToman" > 0),
    CONSTRAINT "payments_purpose_check" CHECK (("purpose" = 'ORDER') = ("orderId" IS NOT NULL))
);

-- CreateIndex
CREATE UNIQUE INDEX "payments_authority_key" ON "payments"("authority");

-- CreateIndex
CREATE UNIQUE INDEX "payments_gatewayOrderId_key" ON "payments"("gatewayOrderId");

-- CreateIndex
CREATE INDEX "payments_userId_initiatedAt_idx" ON "payments"("userId", "initiatedAt" DESC);

-- CreateIndex
CREATE INDEX "payments_status_initiatedAt_idx" ON "payments"("status", "initiatedAt");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- sequential invoice numbers (value taken with nextval() inside the issuing transaction)
CREATE SEQUENCE "invoice_no_seq" START 1001 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;

-- CreateTable
CREATE TABLE "invoices" (
    "id" VARCHAR(26) NOT NULL,
    "no" INTEGER NOT NULL, -- assigned by the application: nextval('"invoice_no_seq"')
    "userId" VARCHAR(26) NOT NULL,
    "kind" "InvoiceKind" NOT NULL,
    "amountToman" INTEGER NOT NULL,
    "orderId" VARCHAR(26),
    "paymentId" VARCHAR(26),
    "buyerName" VARCHAR(80) NOT NULL,
    "buyerPhoneEnc" VARCHAR(400),
    "items" JSONB,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "invoices_amount_check" CHECK ("amountToman" > 0 AND "no" > 0),
    CONSTRAINT "invoices_items_check" CHECK (("kind" <> 'PURCHASE') OR (jsonb_typeof("items") = 'array' AND "items" <> '[]'::jsonb))
);

-- CreateIndex
CREATE UNIQUE INDEX "invoices_no_key" ON "invoices"("no");

-- CreateIndex
CREATE INDEX "invoices_userId_issuedAt_idx" ON "invoices"("userId", "issuedAt" DESC);

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
