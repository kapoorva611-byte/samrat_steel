import { prisma } from "../../db.js";
import { AppError } from "../../errors.js";

export async function createSupplier(value: string | { name: string; address?: string | null; phone?: string | null; email?: string | null; gstin?: string | null }) {
  const input = typeof value === "string" ? { name: value } : value;
  const name = input.name.trim();
  const email = input.email?.trim().toLowerCase() || null;
  const gstin = input.gstin?.trim().toUpperCase() || null;
  const existing = await prisma.supplier.findFirst({ where: { OR: [
    { name: { equals: name, mode: "insensitive" } },
    ...(email ? [{ email: { equals: email, mode: "insensitive" as const } }] : []),
    ...(gstin ? [{ gstin }] : []),
    ...(input.phone?.trim() ? [{ phone: input.phone.trim() }] : []),
  ] }, select: { id: true, name: true } });
  if (existing) throw new AppError(`Supplier already exists: ${existing.name} (supplier #${existing.id})`, 409);
  try {
    return await prisma.supplier.create({ data: { name, address: input.address?.trim() || null, phone: input.phone?.trim() || null, email, gstin } });
  } catch (error) {
    if ((error as { code?: string })?.code === "P2002") throw new AppError("A supplier with this name or GSTIN already exists", 409);
    throw error;
  }
}

export async function createInvoice(input: {
  userId: number; supplierId: number; invoiceNumber: string; invoiceDate?: string; destinationGodownId?: number; note?: string;
  subtotal?: string; taxTotal?: string; discountTotal?: string; invoiceTotal?: string;
  originalDocumentKey?: string; originalDocumentName?: string; originalDocumentType?: string; extractionData?: unknown;
  sourceImportId?: number;
  lines: { lineType?: "STOCK" | "CHARGE"; variantId?: number; description?: string; supplierProductCode?: string; invoiceQuantity: number; unitCost?: string; lineSubtotal?: string; taxRate?: string; taxAmount?: string; discountAmount?: string; lineTotal?: string }[];
}) {
  const stockLines = input.lines.filter((line) => (line.lineType ?? "STOCK") === "STOCK");
  const stockVariantIds = stockLines.map((line) => line.variantId).filter((id): id is number => id !== undefined);
  if (new Set(stockVariantIds).size !== stockVariantIds.length) {
    throw new AppError("Each variant can appear only once on an invoice");
  }
  if (stockVariantIds.length !== stockLines.length) throw new AppError("Every stock invoice line needs a catalogue variant");
  const variants = await prisma.productVariant.count({ where: { id: { in: stockVariantIds } } });
  if (variants !== stockLines.length) throw new AppError("One or more variants do not exist");
  if (input.destinationGodownId && !(await prisma.godown.findFirst({ where: { id: input.destinationGodownId, isActive: true } }))) throw new AppError("Destination godown does not exist or is inactive");
  const normalized = input.invoiceNumber.trim().toLocaleLowerCase();
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(${input.supplierId}, hashtext(${normalized}))::text AS locked`;
    const duplicate = await tx.purchaseInvoice.findFirst({ where: { supplierId: input.supplierId, invoiceNumberNormalized: normalized }, select: { id: true, invoiceNumber: true } });
    if (duplicate) throw new AppError(`This supplier invoice is already recorded as ${duplicate.invoiceNumber} (invoice #${duplicate.id})`, 409);
    const invoice = await tx.purchaseInvoice.create({ data: {
      supplierId: input.supplierId, invoiceNumber: input.invoiceNumber.trim(), invoiceNumberNormalized: normalized,
      ...(input.invoiceDate ? { invoiceDate: new Date(`${input.invoiceDate}T00:00:00.000Z`) } : {}),
      ...(input.destinationGodownId !== undefined && { destinationGodownId: input.destinationGodownId }),
      ...(input.originalDocumentKey && { originalDocumentKey: input.originalDocumentKey }),
      ...(input.originalDocumentName && { originalDocumentName: input.originalDocumentName }),
      ...(input.originalDocumentType && { originalDocumentType: input.originalDocumentType }),
      ...(input.subtotal && { subtotal: input.subtotal }), ...(input.taxTotal && { taxTotal: input.taxTotal }),
      ...(input.discountTotal && { discountTotal: input.discountTotal }), ...(input.invoiceTotal && { invoiceTotal: input.invoiceTotal }),
      ...(input.extractionData !== undefined && { extractionData: input.extractionData as never }),
      ...(input.note ? { note: input.note.trim() } : {}), recordedById: input.userId,
      lines: { create: input.lines.map((line) => ({
        lineType: line.lineType ?? "STOCK", variantId: line.variantId ?? null, invoiceQuantity: line.lineType === "CHARGE" ? 0 : line.invoiceQuantity,
        ...(line.description && { description: line.description.trim() }), ...(line.supplierProductCode && { supplierProductCode: line.supplierProductCode.trim() }),
        ...(line.unitCost && { unitCost: line.unitCost }), ...(line.lineSubtotal && { lineSubtotal: line.lineSubtotal }), ...(line.taxRate && { taxRate: line.taxRate }),
        ...(line.taxAmount && { taxAmount: line.taxAmount }), ...(line.discountAmount && { discountAmount: line.discountAmount }), ...(line.lineTotal && { lineTotal: line.lineTotal }),
      })) },
    }, include: { supplier: true, destinationGodown: true, lines: { include: { variant: { include: { product: true } } } } } });
    for (const line of input.lines) {
      if (line.lineType !== "CHARGE" && line.supplierProductCode && line.variantId) {
        await tx.supplierProductMapping.upsert({
          where: { supplierId_supplierProductCode: { supplierId: input.supplierId, supplierProductCode: line.supplierProductCode.trim() } },
          update: { variantId: line.variantId, createdById: input.userId },
          create: { supplierId: input.supplierId, supplierProductCode: line.supplierProductCode.trim(), variantId: line.variantId, createdById: input.userId },
        });
      }
    }
    if (input.sourceImportId) await tx.purchaseInvoiceImport.update({ where: { id: input.sourceImportId }, data: { status: "IMPORTED", reviewedById: input.userId, reviewedAt: new Date(), importedInvoiceId: invoice.id } });
    return invoice;
  });
}

export async function submitGoodsReceipt(input: {
  userId: number; invoiceId: number; godownId: number; note?: string;
  lines: { invoiceLineId: number; usableQty?: number; physicallyReceivedQty?: number; damagedQty: number; rejectedQty: number; note?: string }[];
}) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "purchase_invoices" WHERE "id" = ${input.invoiceId} FOR UPDATE`;
    const invoice = await tx.purchaseInvoice.findUnique({ where: { id: input.invoiceId }, include: { lines: true } });
    if (!invoice) throw new AppError("Purchase invoice not found", 404);
    if (invoice.status === "CLOSED" || invoice.status === "RECEIVED") throw new AppError("This invoice is already closed", 409);
    if (!invoice.destinationGodownId) throw new AppError("An admin must assign this invoice to a destination godown before receipt");
    if (invoice.destinationGodownId !== input.godownId) throw new AppError("This invoice is assigned to another destination godown", 403);
    const invoiceLineIds = new Set(invoice.lines.map((line) => line.id));
    if (input.lines.some((line) => !invoiceLineIds.has(line.invoiceLineId))) throw new AppError("A receipt line does not belong to this invoice");
    if (new Set(input.lines.map((line) => line.invoiceLineId)).size !== input.lines.length) throw new AppError("Each invoice line can appear only once per goods receipt");
    const shortageByLine = new Map<number, number>();
    for (const line of input.lines) {
      const invoiceLine = invoice.lines.find((candidate) => candidate.id === line.invoiceLineId)!;
      const variantId = invoiceLine.variantId;
      if (variantId === null || invoiceLine.lineType !== "STOCK") throw new AppError("Goods receipts can only include stock invoice lines");
      const usableQty = line.usableQty ?? Math.max(0, (line.physicallyReceivedQty ?? 0) - line.damagedQty - line.rejectedQty);
      const physicallyReceivedQty = line.physicallyReceivedQty ?? usableQty + line.damagedQty + line.rejectedQty;
      if (usableQty + line.damagedQty + line.rejectedQty !== physicallyReceivedQty) throw new AppError("Usable, damaged and rejected quantities must equal total physically delivered");
      const prior = await tx.goodsReceiptLine.aggregate({
        where: { invoiceLineId: line.invoiceLineId, goodsReceipt: { status: { in: ["PENDING", "APPROVED"] } } },
        _sum: { physicallyReceivedQty: true },
      });
      const resolved = await tx.purchaseInvoiceResolution.aggregate({ where: { invoiceLineId: line.invoiceLineId }, _sum: { quantityResolved: true } });
      const remainingBeforeReceipt = invoiceLine.invoiceQuantity - (prior._sum.physicallyReceivedQty ?? 0) - (resolved._sum.quantityResolved ?? 0);
      if (physicallyReceivedQty > remainingBeforeReceipt) {
        throw new AppError(`Physically delivered quantity exceeds the outstanding invoice balance for variant ${variantId}`, 409);
      }
      shortageByLine.set(line.invoiceLineId, Math.max(0, remainingBeforeReceipt - physicallyReceivedQty));
    }
    return tx.goodsReceipt.create({ data: {
      invoiceId: input.invoiceId, godownId: input.godownId, submittedById: input.userId,
      ...(input.note ? { note: input.note.trim() } : {}),
      lines: { create: input.lines.map((line) => {
        const usableQty = line.usableQty ?? Math.max(0, (line.physicallyReceivedQty ?? 0) - line.damagedQty - line.rejectedQty);
        const physicallyReceivedQty = line.physicallyReceivedQty ?? usableQty + line.damagedQty + line.rejectedQty;
        return { invoiceLineId: line.invoiceLineId, physicallyReceivedQty, usableQty, shortageQty: shortageByLine.get(line.invoiceLineId) ?? 0, damagedQty: line.damagedQty, rejectedQty: line.rejectedQty, ...(line.note ? { note: line.note.trim() } : {}) };
      }) },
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
      const accepted = line.usableQty;
      const variantId = line.invoiceLine.variantId;
      if (variantId === null) throw new AppError("A receipt stock line has no catalogue variant", 409);
      if (accepted > 0) {
        await tx.stockLevel.upsert({
          where: { variantId_godownId: { variantId, godownId: receipt.godownId } },
          update: { quantity: { increment: accepted } },
          create: { variantId, godownId: receipt.godownId, quantity: accepted },
        });
        await tx.stockMovement.create({ data: {
          variantId, godownId: receipt.godownId, createdById: input.userId,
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

export async function closePurchaseInvoice(input: { userId: number; invoiceId: number; reason: string; type?: "CREDIT_NOTE" | "SHORTAGE_WRITTEN_OFF" | "OTHER"; creditNoteNumber?: string; creditAmount?: string }) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "purchase_invoices" WHERE "id" = ${input.invoiceId} FOR UPDATE`;
    const invoice = await tx.purchaseInvoice.findUnique({ where: { id: input.invoiceId } });
    if (!invoice) throw new AppError("Purchase invoice not found", 404);
    if (invoice.status === "CLOSED") throw new AppError("This invoice is already closed", 409);
    const pending = await tx.goodsReceipt.count({ where: { invoiceId: invoice.id, status: "PENDING" } });
    if (pending > 0) throw new AppError("Decide all pending goods receipts before resolving this invoice", 409);
    const invoiceLines = await tx.purchaseInvoiceLine.findMany({ where: { invoiceId: invoice.id, lineType: "STOCK" } });
    for (const line of invoiceLines) {
      if (!line.invoiceQuantity) continue;
      const [received, resolved] = await Promise.all([
        tx.goodsReceiptLine.aggregate({ where: { invoiceLineId: line.id, goodsReceipt: { status: "APPROVED" } }, _sum: { physicallyReceivedQty: true } }),
        tx.purchaseInvoiceResolution.aggregate({ where: { invoiceLineId: line.id }, _sum: { quantityResolved: true } }),
      ]);
      const outstanding = Math.max(0, line.invoiceQuantity - (received._sum.physicallyReceivedQty ?? 0) - (resolved._sum.quantityResolved ?? 0));
      if (outstanding > 0) await tx.purchaseInvoiceResolution.create({ data: {
        invoiceId: invoice.id, invoiceLineId: line.id, type: input.type ?? "OTHER", quantityResolved: outstanding,
        ...(input.creditNoteNumber && { creditNoteNumber: input.creditNoteNumber }), ...(input.creditAmount && { creditAmount: input.creditAmount }),
        note: input.reason.trim(), createdById: input.userId,
      } });
    }
    return tx.purchaseInvoice.update({
      where: { id: invoice.id },
      data: { status: "CLOSED", closedAt: new Date(), closedById: input.userId, closureNote: input.reason.trim() },
      include: { supplier: true, closedBy: { select: { id: true, name: true } } },
    });
  });
}
