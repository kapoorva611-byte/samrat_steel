import { prisma } from "../../db.js";
import { AppError } from "../../errors.js";

export async function createSupplier(name: string) {
  return prisma.supplier.create({ data: { name: name.trim() } });
}

export async function createInvoice(input: {
  userId: number; supplierId: number; invoiceNumber: string; invoiceDate?: string; note?: string;
  lines: { variantId: number; invoiceQuantity: number; unitCost?: string }[];
}) {
  if (new Set(input.lines.map((line) => line.variantId)).size !== input.lines.length) {
    throw new AppError("Each variant can appear only once on an invoice");
  }
  const variants = await prisma.productVariant.count({ where: { id: { in: input.lines.map((line) => line.variantId) } } });
  if (variants !== input.lines.length) throw new AppError("One or more variants do not exist");
  return prisma.purchaseInvoice.create({ data: {
    supplierId: input.supplierId, invoiceNumber: input.invoiceNumber.trim(),
    ...(input.invoiceDate ? { invoiceDate: new Date(`${input.invoiceDate}T00:00:00.000Z`) } : {}),
    ...(input.note ? { note: input.note.trim() } : {}), recordedById: input.userId,
    lines: { create: input.lines.map((line) => ({ variantId: line.variantId, invoiceQuantity: line.invoiceQuantity, ...(line.unitCost ? { unitCost: line.unitCost } : {}) })) },
  }, include: { supplier: true, lines: { include: { variant: { include: { product: true } } } } } });
}

export async function submitGoodsReceipt(input: {
  userId: number; invoiceId: number; godownId: number; note?: string;
  lines: { invoiceLineId: number; physicallyReceivedQty: number; shortageQty?: number; damagedQty: number; rejectedQty: number; note?: string }[];
}) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "purchase_invoices" WHERE "id" = ${input.invoiceId} FOR UPDATE`;
    const invoice = await tx.purchaseInvoice.findUnique({ where: { id: input.invoiceId }, include: { lines: true } });
    if (!invoice) throw new AppError("Purchase invoice not found", 404);
    if (invoice.status === "CLOSED" || invoice.status === "RECEIVED") throw new AppError("This invoice is already closed", 409);
    const invoiceLineIds = new Set(invoice.lines.map((line) => line.id));
    if (input.lines.some((line) => !invoiceLineIds.has(line.invoiceLineId))) throw new AppError("A receipt line does not belong to this invoice");
    if (new Set(input.lines.map((line) => line.invoiceLineId)).size !== input.lines.length) throw new AppError("Each invoice line can appear only once per goods receipt");
    for (const line of input.lines) {
      const prior = await tx.goodsReceiptLine.aggregate({
        where: { invoiceLineId: line.invoiceLineId, goodsReceipt: { status: { in: ["PENDING", "APPROVED"] } } },
        _sum: { physicallyReceivedQty: true },
      });
      const invoiceLine = invoice.lines.find((candidate) => candidate.id === line.invoiceLineId)!;
      const remainingBeforeReceipt = invoiceLine.invoiceQuantity - (prior._sum.physicallyReceivedQty ?? 0);
      if (line.physicallyReceivedQty + (line.shortageQty ?? 0) > remainingBeforeReceipt) {
        throw new AppError(`Counted plus reported shortage quantity exceeds the invoice balance for variant ${invoiceLine.variantId}`, 409);
      }
    }
    return tx.goodsReceipt.create({ data: {
      invoiceId: input.invoiceId, godownId: input.godownId, submittedById: input.userId,
      ...(input.note ? { note: input.note.trim() } : {}),
      lines: { create: input.lines.map((line) => ({ ...line, shortageQty: line.shortageQty ?? 0, ...(line.note ? { note: line.note.trim() } : {}) })) },
    }, include: { invoice: { include: { supplier: true } }, godown: true, submittedBy: { select: { id: true, name: true } }, lines: { include: { invoiceLine: { include: { variant: { include: { product: true } } } } } } } });
  });
}

export async function decideGoodsReceipt(input: { userId: number; receiptId: number; decision: "APPROVE" | "REJECT"; rejectionReason?: string }) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "goods_receipts" WHERE "id" = ${input.receiptId} FOR UPDATE`;
    const receipt = await tx.goodsReceipt.findUnique({
      where: { id: input.receiptId },
      include: { invoice: { include: { lines: true } }, lines: { include: { invoiceLine: true } } },
    });
    if (!receipt) throw new AppError("Goods receipt not found", 404);
    if (receipt.status !== "PENDING") throw new AppError("This goods receipt has already been decided", 409);
    if (receipt.submittedById === input.userId) throw new AppError("You cannot approve your own goods receipt", 403);
    if (input.decision === "REJECT") {
      return tx.goodsReceipt.update({ where: { id: receipt.id }, data: {
        status: "REJECTED", decidedById: input.userId, decidedAt: new Date(), rejectionReason: input.rejectionReason!.trim(),
      }, include: { invoice: { include: { supplier: true } }, godown: true, submittedBy: { select: { id: true, name: true } }, decidedBy: { select: { id: true, name: true } }, lines: { include: { invoiceLine: { include: { variant: { include: { product: true } } } } } } } });
    }
    for (const line of receipt.lines) {
      const accepted = line.physicallyReceivedQty - line.damagedQty - line.rejectedQty;
      if (accepted > 0) {
        await tx.stockLevel.upsert({
          where: { variantId_godownId: { variantId: line.invoiceLine.variantId, godownId: receipt.godownId } },
          update: { quantity: { increment: accepted } },
          create: { variantId: line.invoiceLine.variantId, godownId: receipt.godownId, quantity: accepted },
        });
        await tx.stockMovement.create({ data: {
          variantId: line.invoiceLine.variantId, godownId: receipt.godownId, createdById: input.userId,
          quantityChange: accepted, reason: "RECEIPT", note: `Goods receipt #${receipt.id}${line.note ? `: ${line.note}` : ""}`,
          referenceType: "GOODS_RECEIPT", referenceId: String(receipt.id),
        } });
      }
      await tx.goodsReceiptLine.update({ where: { id: line.id }, data: { approvedQty: accepted } });
    }
    const updated = await tx.goodsReceipt.update({ where: { id: receipt.id }, data: { status: "APPROVED", decidedById: input.userId, decidedAt: new Date() } });
    const approved = await tx.goodsReceiptLine.groupBy({ by: ["invoiceLineId"], where: { goodsReceipt: { invoiceId: receipt.invoiceId, status: "APPROVED" } }, _sum: { physicallyReceivedQty: true } });
    const allReceived = receipt.invoice.lines.every((line) => (approved.find((entry) => entry.invoiceLineId === line.id)?._sum.physicallyReceivedQty ?? 0) >= line.invoiceQuantity);
    await tx.purchaseInvoice.update({ where: { id: receipt.invoiceId }, data: { status: allReceived ? "RECEIVED" : "PARTIALLY_RECEIVED" } });
    return tx.goodsReceipt.findUniqueOrThrow({ where: { id: updated.id }, include: { invoice: { include: { supplier: true } }, godown: true, submittedBy: { select: { id: true, name: true } }, decidedBy: { select: { id: true, name: true } }, lines: { include: { invoiceLine: { include: { variant: { include: { product: true } } } } } } } });
  });
}

export async function closePurchaseInvoice(input: { userId: number; invoiceId: number; reason: string }) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "purchase_invoices" WHERE "id" = ${input.invoiceId} FOR UPDATE`;
    const invoice = await tx.purchaseInvoice.findUnique({ where: { id: input.invoiceId } });
    if (!invoice) throw new AppError("Purchase invoice not found", 404);
    if (invoice.status === "CLOSED") throw new AppError("This invoice is already closed", 409);
    const pending = await tx.goodsReceipt.count({ where: { invoiceId: invoice.id, status: "PENDING" } });
    if (pending > 0) throw new AppError("Decide all pending goods receipts before resolving this invoice", 409);
    return tx.purchaseInvoice.update({
      where: { id: invoice.id },
      data: { status: "CLOSED", closedAt: new Date(), closedById: input.userId, closureNote: input.reason.trim() },
      include: { supplier: true, closedBy: { select: { id: true, name: true } } },
    });
  });
}
