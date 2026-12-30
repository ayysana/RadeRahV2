import { Module } from "@nestjs/common";
import { LearningModule } from "../learning/learning.module.js";
import { BillingAdminController, MeBillingController, PaymentsController } from "./billing.controllers.js";
import { InvoiceService } from "./invoices.service.js";
import { OrdersService } from "./orders.service.js";
import { PaymentsService } from "./payments.service.js";
import { WalletService } from "./wallet.service.js";

/** Billing (Phase 5): wallet ledger, orders, gateway payments, invoices. */
@Module({
  imports: [LearningModule],
  controllers: [PaymentsController, MeBillingController, BillingAdminController],
  providers: [WalletService, InvoiceService, OrdersService, PaymentsService],
  exports: [WalletService, InvoiceService, OrdersService, PaymentsService],
})
export class BillingModule {}
