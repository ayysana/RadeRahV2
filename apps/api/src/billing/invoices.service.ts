import { Injectable } from "@nestjs/common";
import { notFound } from "../common/index.js";
import { FieldCipher } from "../crypto/index.js";
import { PrismaService, type TransactionClient } from "../prisma/index.js";
import type { InvoiceDto, InvoiceKind, OrderItemDto } from "@raderah/shared";
import type { Invoice, Prisma } from "../generated/prisma/client.js";

/** what an invoice needs at issuing time (inside the payment/order transaction) */
export interface IssueInput {
  kind: InvoiceKind;
  userId: string;
  amountToman: number;
  orderId?: string | null;
  paymentId?: string | null;
  buyerName: string;
  /** sealed E.164 phone, copied from the user row (may be unreadable → left out) */
  buyerPhoneEnc?: string | null;
  items?: OrderItemDto[] | null;
}

export const toInvoiceDto = (cipher: FieldCipher, row: Invoice): InvoiceDto => {
  let buyerPhone: string | null = null;
  if (row.buyerPhoneEnc) {
    try {
      buyerPhone = cipher.decrypt(row.buyerPhoneEnc);
    } catch {
      buyerPhone = null; // unreadable sealed value (rotated keys): the invoice stays valid without it
    }
  }
  return {
    id: row.id,
    no: row.no,
    userId: row.userId,
    kind: row.kind,
    amountToman: row.amountToman,
    orderId: row.orderId,
    paymentId: row.paymentId,
    buyerName: row.buyerName,
    buyerPhone,
    items: (row.items as OrderItemDto[] | null) ?? null,
    issuedAt: row.issuedAt.toISOString(),
  };
};

/** Invoices are issued once per successful payment and never modified afterwards. */
@Injectable()
export class InvoiceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cipher: FieldCipher,
  ) {}

  /** Sequential numbers come from a Postgres sequence inside the caller's transaction. */
  async issue(tx: TransactionClient, input: IssueInput): Promise<Invoice> {
    const rows = await tx.$queryRaw<{ no: bigint }[]>`SELECT nextval('"invoice_no_seq"') AS "no"`;
    return tx.invoice.create({
      data: {
        no: Number(rows[0]!.no),
        kind: input.kind,
        userId: input.userId,
        amountToman: input.amountToman,
        orderId: input.orderId ?? null,
        paymentId: input.paymentId ?? null,
        buyerName: input.buyerName,
        buyerPhoneEnc: input.buyerPhoneEnc ?? null,
        items:
          input.kind === "PURCHASE"
            ? (JSON.parse(JSON.stringify(input.items ?? [])) as Prisma.InputJsonValue)
            : undefined,
      },
    });
  }

  async list(
    userId: string,
    page: number,
    pageSize: number,
  ): Promise<{ items: InvoiceDto[]; total: number }> {
    const where = { userId };
    const [total, rows] = await Promise.all([
      this.prisma.invoice.count({ where }),
      this.prisma.invoice.findMany({
        where,
        orderBy: { issuedAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items: rows.map((r) => toInvoiceDto(this.cipher, r)), total };
  }

  /** Owner or staff (the caller checks the role). */
  async get(id: string): Promise<InvoiceDto> {
    const row = await this.prisma.invoice.findUnique({ where: { id } });
    if (!row) throw notFound("صورتحساب");
    return toInvoiceDto(this.cipher, row);
  }

  byOrder(orderId: string): Promise<Invoice[]> {
    return this.prisma.invoice.findMany({ where: { orderId } });
  }
}
