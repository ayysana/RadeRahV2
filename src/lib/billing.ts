import type { InvoiceDto, OrderStatus, PaymentDto, PaymentStatus, WalletTransactionDto, WalletTxnKind } from "@raderah/shared";
import type { WalletTx } from "./store";

/* ───────────── Phase 5: wallet, payments, invoices (labels + view models) ───────────── */

const TXN_LABEL: Record<WalletTxnKind, string> = {
  WELCOME_BONUS: "هدیهٔ خوش‌آمدگویی",
  TOPUP: "شارژ کیف پول",
  PURCHASE: "خرید دوره",
  REFUND: "استرداد به کیف پول",
  ADJUSTMENT: "تنظیم موجودی",
};

export const toWalletTx = (t: WalletTransactionDto): WalletTx => ({
  id: t.id,
  date: Date.parse(t.createdAt),
  title: t.description || TXN_LABEL[t.kind],
  amount: t.amountToman,
});

export const PAYMENT_LABEL: Record<PaymentStatus, string> = {
  PENDING: "در انتظار تأیید درگاه",
  PAID: "پرداخت‌شده",
  FAILED: "ناموفق",
};

export const ORDER_LABEL: Record<OrderStatus, string> = {
  PENDING: "در انتظار پرداخت",
  PAID: "پرداخت‌شده",
  CANCELLED: "لغوشده",
  REFUNDED: "مستردشده",
};

export const gatewayLabel = (g: "ZARINPAL" | "IDPAY" | "zarinpal" | "idpay"): string =>
  g.toUpperCase() === "ZARINPAL" ? "زرین‌پال" : "آیدی‌پی";

export const INVOICE_KIND_LABEL: Record<InvoiceDto["kind"], string> = { PURCHASE: "خرید دوره", TOPUP: "افزایش اعتبار کیف پول" };

export const paymentTitle = (p: Pick<PaymentDto, "purpose" | "description">): string =>
  p.purpose === "WALLET_TOPUP" ? "افزایش اعتبار کیف پول" : p.description || "خرید دوره";
