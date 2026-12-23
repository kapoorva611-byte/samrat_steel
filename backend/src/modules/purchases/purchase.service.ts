import { checkProposals, draftFor, resolveInvoiceModels, sourceKey, type InvoiceModel } from "./invoiceModels.js";
import { mappingKey } from "./invoiceMatching.js";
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
  canPrice?: boolean;
  lines: { sellingPrice?: string; newModel?: InvoiceModel; lineType?: "STOCK" | "CHARGE"; variantId?: number; description?: string; supplierProductCode?: string; invoiceQuantity: number; unitCost?: string; lineSubtotal?: string; taxRate?: string; taxAmount?: string; discountAmount?: string; lineTotal?: string }[];
}) {
  const stockLines = input.lines.filter((line) => (line.lineType ?? "STOCK") === "STOCK");
  const prices = stockLines.filter(line => line.sellingPrice !== undefined);
  if (prices.length && !input.canPrice) throw new AppError("Catalogue permission is required to change selling prices", 403);
  const stockVariantIds = stockLines.map((line) => line.variantId).filter((id): id is number => id !== undefined);
  if (new Set(stockVariantIds).size !== stockVariantIds.length) {
    throw new AppError("Each variant can appear only once on an invoice");
  }
  const proposals = stockLines.filter((line) => line.newModel);
  if (proposals.length && (!input.sourceImportId || proposals.some((line) => line.variantId !== undefined)))
    throw new AppError("Review new models on an uploaded invoice.");
  if (proposals.length) checkProposals(stockLines);
  if (stockVariantIds.length + proposals.length !== stockLines.length) throw new AppError("Every stock invoice line needs a catalogue variant");
  if (!await prisma.supplier.findFirst({where:{id:input.supplierId,isActive:true}})) throw new AppError("Choose an active supplier");
  const variants = await prisma.productVariant.count({ where: { isActive:true, product:{isActive:true}, id: { in: stockVariantIds } } });
  if (variants !== stockVariantIds.length) throw new AppError("One or more variants do not exist");
  if (input.destinationGodownId && !(await prisma.godown.findFirst({ where: { id: input.destinationGodownId, isActive: true } }))) throw new AppError("Destination godown does not exist or is inactive");
  const normalized = input.invoiceNumber.trim().toLocaleLowerCase();
  const yearOf = (date:string)=>Number(date.slice(0,4))-Number(Number(date.slice(5,7))<4);
  const year = input.invoiceDate ? yearOf(input.invoiceDate) : null;
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(${input.supplierId}, hashtext(${normalized}))::text AS locked`;
    const invoices = await tx.purchaseInvoice.findMany({
      where: { supplierId:input.supplierId, invoiceNumber:{equals:input.invoiceNumber.trim(),mode:"insensitive"} },
      select:{id:true,invoiceNumber:true,invoiceDate:true},
    });
    const duplicate = invoices.find(i=>!i.invoiceDate || !year || yearOf(i.invoiceDate.toISOString())===year);
    if (duplicate) throw new AppError(`This supplier invoice is already recorded as ${duplicate.invoiceNumber} (invoice #${duplicate.id})`, 409);
    // Explicitly entered prices only. Invoice, catalogue and import decision commit together.
    for (const item of prices.filter(p => p.variantId).sort((a,b) => a.variantId! - b.variantId!)) {
      await tx.productVariant.update({
        where: {id:item.variantId!, isActive:true}, data: {listPrice:item.sellingPrice!},
      });
    }
    const invoice = await tx.purchaseInvoice.create({ data: {
      supplierId: input.supplierId, invoiceNumber: input.invoiceNumber.trim(), invoiceNumberNormalized: year ? JSON.stringify([year,normalized]) : normalized,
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
    if (proposals.length) {
      // The extraction snapshot records the admin's choice even after the real variant is linked.
      const invoiceModels: Record<string, InvoiceModel> = {};
      for (const p of proposals) {
        const line = invoice.lines.find((l) => l.lineType === "STOCK" && sourceKey(l) === sourceKey(p));
        if (!line || line.variantId !== null) throw new AppError("Check the new model's invoice line.", 409);
        invoiceModels[line.id] = { ...p.newModel!, ...(p.sellingPrice && {sellingPrice:p.sellingPrice}) };
      }
      const extractionData = { ...(input.extractionData as object), invoiceModels };
      await tx.purchaseInvoice.update({ where: { id: invoice.id }, data: { extractionData } });
      invoice.extractionData = extractionData;
    }
    for (const line of input.lines) {
      const key=mappingKey(line);
      if (line.lineType !== "CHARGE" && key && line.variantId && input.lines.filter(other=>mappingKey(other)===key).length===1) {
        await tx.supplierProductMapping.upsert({
          where: { supplierId_supplierProductCode: { supplierId: input.supplierId, supplierProductCode: key } },
          update: { variantId: line.variantId, createdById: input.userId },
          create: { supplierId: input.supplierId, supplierProductCode: key, variantId: line.variantId, createdById: input.userId },
        });
      }
    }
    if (input.sourceImportId) await tx.purchaseInvoiceImport.update({ where: { id: input.sourceImportId, status: "REVIEW" }, data: { status: "IMPORTED", reviewedById: input.userId, reviewedAt: new Date(), importedInvoiceId: invoice.id } });
    return invoice;
  }, {timeout:60000});
}

export async function submitGoodsReceipt(input: {
  userId: number; invoiceId: number; godownId: number; note?: string; draft?: boolean; correctionOfId?: number;
  lines: { invoiceLineId: number; usableQty?: number; physicallyReceivedQty?: number; damagedQty: number; rejectedQty: number; note?: string }[];
}) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "purchase_invoices" WHERE "id" = ${input.invoiceId} FOR UPDATE`;
    const invoice = await tx.purchaseInvoice.findUnique({ where: { id: input.invoiceId }, include: { lines: true } });
    if (!invoice) throw new AppError("Purchase invoice not found", 404);
    if (invoice.status === "CLOSED" || invoice.status === "RECEIVED") throw new AppError("This invoice is already closed", 409);
    if (!invoice.destinationGodownId) throw new AppError("An admin must assign this invoice to a destination godown before receipt");
    if (invoice.destinationGodownId !== input.godownId) throw new AppError("This invoice is assigned to another destination godown", 403);
    if (input.correctionOfId && !await tx.goodsReceipt.findFirst({where:{id:input.correctionOfId,invoiceId:invoice.id,submittedById:input.userId,status:"RETURNED",correction:null}}))
      throw new AppError("This correction is unavailable",409);
    if (await tx.goodsReceipt.findFirst({where:{invoiceId:invoice.id,status:"PENDING"}})) throw new AppError("Wait for the pending delivery to be reviewed",409);
    const invoiceLineIds = new Set(invoice.lines.map((line) => line.id));
    if (input.lines.some((line) => !invoiceLineIds.has(line.invoiceLineId))) throw new AppError("A receipt line does not belong to this invoice");
    if (new Set(input.lines.map((line) => line.invoiceLineId)).size !== input.lines.length) throw new AppError("Each invoice line can appear only once per goods receipt");
    if (!input.draft && !input.lines.some(line=>(line.physicallyReceivedQty ?? (line.usableQty ?? 0)+line.damagedQty+line.rejectedQty)>0))
      throw new AppError("Enter at least one received item before submitting");
    const delivered = await tx.goodsReceiptLine.groupBy({
      by:["invoiceLineId"],where:{goodsReceipt:{invoiceId:invoice.id,status:"APPROVED"}},_sum:{physicallyReceivedQty:true},
    });
    const received = new Map(delivered.map(d=>[d.invoiceLineId,d._sum.physicallyReceivedQty ?? 0]));
    const resolutions = await tx.purchaseInvoiceResolution.groupBy({
      by:["invoiceLineId"],where:{invoiceId:invoice.id},_sum:{quantityResolved:true},
    });
    const resolved = new Map(resolutions.map(d=>[d.invoiceLineId,d._sum.quantityResolved ?? 0]));
    const shortageByLine = new Map<number, number>();
    for (const line of input.lines) {
      const invoiceLine = invoice.lines.find((candidate) => candidate.id === line.invoiceLineId)!;
      const variantId = invoiceLine.variantId;
      if (invoiceLine.lineType !== "STOCK" || (variantId === null && !draftFor(invoice.extractionData, invoiceLine.id))) throw new AppError("Goods receipts can only include stock invoice lines");
      if (line.usableQty === undefined && line.physicallyReceivedQty === undefined) throw new AppError("Enter the received quantity");
      const usableQty = line.usableQty ?? Math.max(0, (line.physicallyReceivedQty ?? 0) - line.damagedQty - line.rejectedQty);
      const physicallyReceivedQty = line.physicallyReceivedQty ?? usableQty + line.damagedQty + line.rejectedQty;
      if (usableQty + line.damagedQty + line.rejectedQty !== physicallyReceivedQty) throw new AppError("Usable, damaged and rejected quantities must equal total physically delivered");
      const remainingBeforeReceipt = invoiceLine.invoiceQuantity - (received.get(line.invoiceLineId) ?? 0) - (resolved.get(line.invoiceLineId) ?? 0);
      if (physicallyReceivedQty > remainingBeforeReceipt) {
        throw new AppError(`Physically delivered quantity exceeds the outstanding invoice balance for ${variantId ?? invoiceLine.description}`, 409);
      }
      shortageByLine.set(line.invoiceLineId, Math.max(0, remainingBeforeReceipt - physicallyReceivedQty));
    }
    const draft = await tx.goodsReceipt.findFirst({where:{invoiceId:invoice.id,submittedById:input.userId,status:"DRAFT"}});
    if (draft) await tx.goodsReceiptLine.deleteMany({where:{goodsReceiptId:draft.id}});
    const values = {
      status:input.draft ? "DRAFT" as const : "PENDING" as const,
      submittedAt:new Date(), note: input.note?.trim() || null,
      correctionOfId: input.draft ? null : input.correctionOfId ?? null,
      invoiceId: input.invoiceId, godownId: input.godownId, submittedById: input.userId,
      lines: { create: input.lines.map((line) => {
        const usableQty = line.usableQty ?? Math.max(0, (line.physicallyReceivedQty ?? 0) - line.damagedQty - line.rejectedQty);
        const physicallyReceivedQty = line.physicallyReceivedQty ?? usableQty + line.damagedQty + line.rejectedQty;
        return { invoiceLineId: line.invoiceLineId, physicallyReceivedQty, usableQty, shortageQty: shortageByLine.get(line.invoiceLineId) ?? 0, damagedQty: line.damagedQty, rejectedQty: line.rejectedQty, ...(line.note ? { note: line.note.trim() } : {}) };
      }) },
    };
    return tx.goodsReceipt.upsert({where:{id:draft?.id ?? -1},create:values,update:values, include: { invoice: { include: { supplier: true } }, godown: true, submittedBy: { select: { id: true, name: true } }, lines: { include: { invoiceLine: { include: { variant: { include: { product: true } } } } } } } });
  }, {timeout:60000});
}

export async function decideGoodsReceipt(input: { canPrice?: boolean; prices?: { invoiceLineId: number; sellingPrice: string }[]; canManageCatalogue?: boolean; links?: { invoiceLineId: number; variantId: number }[]; userId: number; receiptId: number; decision: "APPROVE" | "REJECT" | "RETURN"; rejectionReason?: string }) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "goods_receipts" WHERE "id" = ${input.receiptId} FOR UPDATE`;
    const receipt = await tx.goodsReceipt.findUnique({
      where: { id: input.receiptId },
      include: { invoice: { include: { lines: true } }, lines: { include: { invoiceLine: true } } },
    });
    if (!receipt) throw new AppError("Goods receipt not found", 404);
    if (receipt.status !== "PENDING") throw new AppError("This goods receipt has already been decided", 409);
    if (receipt.submittedById === input.userId) throw new AppError("You cannot approve your own goods receipt", 403);
    await tx.$queryRaw`SELECT id FROM purchase_invoices WHERE id = ${receipt.invoiceId} FOR UPDATE`;
    if (input.decision !== "APPROVE") {
      return tx.goodsReceipt.update({ where: { id: receipt.id }, data: {
        status: input.decision === "RETURN" ? "RETURNED" : "REJECTED", decidedById: input.userId, decidedAt: new Date(), rejectionReason: input.rejectionReason!.trim(),
      }, include: { invoice: { include: { supplier: true } }, godown: true, submittedBy: { select: { id: true, name: true } }, decidedBy: { select: { id: true, name: true } }, lines: { include: { invoiceLine: { include: { variant: { include: { product: true } } } } } } } });
    }
    const missing = receipt.lines.filter((l) => l.invoiceLine.variantId === null && l.physicallyReceivedQty > 0);
    if (missing.length && !input.canManageCatalogue)
      throw new AppError("An admin with catalogue permission must approve these new models", 403);
    const links = input.links ?? [];
    if (new Set(links.map((l) => l.invoiceLineId)).size !== links.length ||
        links.some((link) => !missing.some((row) => row.invoiceLineId === link.invoiceLineId)))
      throw new AppError("Only unlinked models on this receipt may be matched.");
    const prices = new Map(input.prices?.map(p=>[p.invoiceLineId, p.sellingPrice]));
    if (prices.size && !input.canPrice) throw new AppError("Only Admin can set prices", 403);
    if (prices.size !== (input.prices?.length ?? 0) || [...prices.keys()].some(id =>
      !receipt.lines.some(l => l.invoiceLineId === id && l.usableQty > 0)))
      throw new AppError("Set prices only for usable items in this count.");
    const models = await resolveInvoiceModels(tx, receipt.invoice, missing.map((l) => l.invoiceLine), input.userId, links);
    for (const line of receipt.lines) {
      const accepted = line.usableQty;
      const variantId = line.invoiceLine.variantId ?? models.get(line.invoiceLineId);
      if (!variantId) {
        if (line.physicallyReceivedQty || accepted) throw new AppError("A receipt stock line has no catalogue variant", 409);
        await tx.goodsReceiptLine.update({ where: { id: line.id }, data: { approvedQty: 0 } });
        continue;
      }
      let balanceAfter: number;
      if (accepted > 0) {
        // The most recently accepted delivery supplies the invoice rate. Missing rates never erase a cost.
        const rate = line.invoiceLine.unitCost;
        if (rate !== null) {
          await tx.variantCost.upsert({ where: { variantId },
            update: { purchasePrice: rate }, create: { variantId, purchasePrice: rate } });
        }
        const listPrice = prices.get(line.invoiceLineId);
        if (listPrice) await tx.productVariant.update({where:{id:variantId},data:{listPrice}});
        const level = await tx.stockLevel.upsert({
          where: { variantId_godownId: { variantId, godownId: receipt.godownId } },
          update: { quantity: { increment: accepted } },
          create: { variantId, godownId: receipt.godownId, quantity: accepted },
        });
        balanceAfter = level.quantity;
        await tx.stockMovement.create({ data: {
          variantId, godownId: receipt.godownId, createdById: input.userId,
          quantityChange: accepted, reason: "RECEIPT", note: `Goods receipt #${receipt.id}${line.note ? `: ${line.note}` : ""}`,
          referenceType: "GOODS_RECEIPT", referenceId: String(receipt.id),
        } });
      } else {
        balanceAfter = (await tx.stockLevel.findUnique({where:{variantId_godownId:{variantId,godownId:receipt.godownId}}}))?.quantity ?? 0;
      }
      await tx.goodsReceiptLine.update({ where: { id: line.id }, data: { approvedQty: accepted, balanceBefore:balanceAfter-accepted,balanceAfter } });
    }
    const updated = await tx.goodsReceipt.update({ where: { id: receipt.id }, data: { status: "APPROVED", decidedById: input.userId, decidedAt: new Date() } });
    const approved = await tx.goodsReceiptLine.groupBy({ by: ["invoiceLineId"], where: { goodsReceipt: { invoiceId: receipt.invoiceId, status: "APPROVED" } }, _sum: { physicallyReceivedQty: true } });
    const allReceived = receipt.invoice.lines.filter(l=>l.lineType==="STOCK").every((line) => (approved.find((entry) => entry.invoiceLineId === line.id)?._sum.physicallyReceivedQty ?? 0) >= line.invoiceQuantity);
    await tx.purchaseInvoice.update({ where: { id: receipt.invoiceId }, data: { status: allReceived ? "RECEIVED" : "PARTIALLY_RECEIVED" } });
    return tx.goodsReceipt.findUniqueOrThrow({ where: { id: updated.id }, include: { invoice: { include: { supplier: true } }, godown: true, submittedBy: { select: { id: true, name: true } }, decidedBy: { select: { id: true, name: true } }, lines: { include: { invoiceLine: { include: { variant: { include: { product: true } } } } } } } });
  }, {timeout:60000});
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
    // Batch the two totals once per invoice, even for deliveries with hundreds of lines.
    const receipts = await tx.goodsReceiptLine.groupBy({
      by: ["invoiceLineId"], where: { goodsReceipt: { invoiceId: invoice.id, status: "APPROVED" } },
      _sum: { physicallyReceivedQty: true },
    });
    const resolutions = await tx.purchaseInvoiceResolution.groupBy({
      by: ["invoiceLineId"], where: { invoiceId: invoice.id }, _sum: { quantityResolved: true },
    });
    const received = new Map(receipts.map(r => [r.invoiceLineId, r._sum.physicallyReceivedQty ?? 0]));
    const resolved = new Map(resolutions.map(r => [r.invoiceLineId, r._sum.quantityResolved ?? 0]));
    const data = invoiceLines.flatMap(line => {
      const outstanding = line.invoiceQuantity - (received.get(line.id) ?? 0) - (resolved.get(line.id) ?? 0);
      if (outstanding <= 0) return [];
      return [{
        invoiceId: invoice.id, invoiceLineId: line.id, type: input.type ?? "OTHER" as const, quantityResolved: outstanding,
        ...(input.creditNoteNumber && { creditNoteNumber: input.creditNoteNumber }), ...(input.creditAmount && { creditAmount: input.creditAmount }),
        note: input.reason.trim(), createdById: input.userId,
      }];
    });
    if (data.length) await tx.purchaseInvoiceResolution.createMany({ data });
    return tx.purchaseInvoice.update({
      where: { id: invoice.id },
      data: { status: "CLOSED", closedAt: new Date(), closedById: input.userId, closureNote: input.reason.trim() },
      include: { supplier: true, closedBy: { select: { id: true, name: true } } },
    });
  });
}
