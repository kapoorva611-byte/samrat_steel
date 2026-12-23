import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../db.js";
import { canSetPrices, requireAnyPermission, requirePermission } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { assertAssignedGodown, isStockAdmin, visibleGodownIds } from "../inventory/godownAccess.js";
import { draftFor } from "./invoiceModels.js";
import { closePurchaseInvoice, createInvoice, createSupplier, decideGoodsReceipt, submitGoodsReceipt } from "./purchase.service.js";
import { goodsReceiptDecisionSchema, goodsReceiptSchema, invoiceClosureSchema, invoiceSchema, supplierSchema } from "./purchase.schemas.js";
import { purchaseImportsRouter } from "./purchaseImports.routes.js";
import { readObject } from "../../storage/imageStorage.js";
import { AppError } from "../../errors.js";

export const purchasesRouter = Router();
purchasesRouter.use("/imports", purchaseImportsRouter);

purchasesRouter.get("/suppliers", requirePermission("purchases.manage"), async (_req, res) => {
  res.json(await prisma.supplier.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }));
});

purchasesRouter.post("/suppliers", requirePermission("purchases.manage"), validateBody(supplierSchema), async (req, res) => {
  res.status(201).json(await createSupplier(req.body));
});

purchasesRouter.get("/suppliers/:id", requirePermission("purchases.manage"), async (req, res) => {
  const supplierId = Number(req.params.id);
  if (!Number.isSafeInteger(supplierId) || supplierId <= 0) throw new AppError("Invalid supplier id");
  const allowed = isStockAdmin(req.user!) ? null : await visibleGodownIds(req.user!);
  const supplier = await prisma.supplier.findUnique({ where: { id: supplierId }, include: {
    invoices: {
      where: allowed === null ? {} : { destinationGodownId: { in: allowed ?? [] } },
      orderBy: [{ invoiceDate: "desc" }, { createdAt: "desc" }],
      include: {
        destinationGodown: true,
        resolutions: { orderBy: { createdAt: "asc" } },
        lines: {
          include: {
            variant: { include: { product: true } },
            receiptLines: {
              where: { goodsReceipt: { status: { not: "DRAFT" } } },
              include: {
                goodsReceipt: {
                  include: {
                    submittedBy: { select: { id: true, name: true } },
                    decidedBy: { select: { id: true, name: true } },
                  },
                },
              },
            },
          },
        },
      },
    },
  } });
  if (!supplier) throw new AppError("Supplier not found", 404);
  res.json(supplier);
});

purchasesRouter.patch("/suppliers/:id", requirePermission("purchases.manage"), validateBody(supplierSchema), async (req, res) => {
  const supplierId = Number(req.params.id);
  if (!Number.isSafeInteger(supplierId) || supplierId <= 0) throw new AppError("Invalid supplier id");
  const existing = await prisma.supplier.findUnique({ where: { id: supplierId }, select: { id: true } });
  if (!existing) throw new AppError("Supplier not found", 404);
  const duplicate = await prisma.supplier.findFirst({ where: {
    id: { not: supplierId },
    OR: [
      { name: { equals: req.body.name.trim(), mode: "insensitive" } },
      ...(req.body.email ? [{ email: { equals: req.body.email.trim(), mode: "insensitive" as const } }] : []),
      ...(req.body.gstin ? [{ gstin: req.body.gstin.trim().toUpperCase() }] : []),
    ],
  }, select: { id: true, name: true } });
  if (duplicate) throw new AppError(`Supplier details match existing supplier ${duplicate.name} (#${duplicate.id})`, 409);
  try {
    res.json(await prisma.supplier.update({ where: { id: supplierId }, data: { ...req.body, ...(req.body.email !== undefined && { email: req.body.email?.trim().toLowerCase() || null }), ...(req.body.gstin !== undefined && { gstin: req.body.gstin?.trim().toUpperCase() || null }) } }));
  } catch (error) {
    if ((error as { code?: string })?.code === "P2002") throw new AppError("A supplier with this name or GSTIN already exists", 409);
    throw error;
  }
});

purchasesRouter.get("/invoices", requireAnyPermission("purchases.manage", "stock.request"), async (req, res) => {
  const allowed = isStockAdmin(req.user!) ? null : await visibleGodownIds(req.user!);
  const invoices = await prisma.purchaseInvoice.findMany({
    where: allowed === null ? {} : { destinationGodownId: { in: allowed ?? [] } },
    orderBy: { createdAt: "desc" },
    include: {
      supplier: true,
      destinationGodown: true,
      recordedBy: { select: { id: true, name: true } },
      closedBy: { select: { id: true, name: true } },
      resolutions: { orderBy: { createdAt: "asc" } },
      lines: { include: { variant: { include: { product: true } }, receiptLines: { where: { goodsReceipt: { status: { in: ["APPROVED", "PENDING"] } } }, select: { physicallyReceivedQty: true, approvedQty: true, damagedQty: true, rejectedQty: true, shortageQty: true, goodsReceipt: { select: { status: true } } } } } },
    },
  });
  res.json(invoices.map((invoice) => ({
    ...invoice,
    extractionData: undefined,
    lines: invoice.lines.map((line) => ({
      ...line,
      ...(!line.variantId && { newModel: draftFor(invoice.extractionData, line.id) }),
      approvedPhysicalQuantity: line.receiptLines.filter((receipt) => receipt.goodsReceipt.status === "APPROVED").reduce((total, receipt) => total + receipt.physicallyReceivedQty, 0),
      approvedStockQuantity: line.receiptLines.reduce((total, receipt) => total + (receipt.approvedQty ?? 0), 0),
      pendingPhysicalQuantity: line.receiptLines.filter((receipt) => receipt.goodsReceipt.status === "PENDING").reduce((total, receipt) => total + receipt.physicallyReceivedQty, 0),
      resolvedQuantity: invoice.resolutions.filter((resolution) => resolution.invoiceLineId === line.id).reduce((total, resolution) => total + resolution.quantityResolved, 0),
      outstandingQuantity: Math.max(0, line.invoiceQuantity - line.receiptLines.reduce((total, receipt) => total + receipt.physicallyReceivedQty, 0) - invoice.resolutions.filter((resolution) => resolution.invoiceLineId === line.id).reduce((total, resolution) => total + resolution.quantityResolved, 0)),
      hasDiscrepancy: line.receiptLines.some(receipt => receipt.damagedQty > 0 || receipt.rejectedQty > 0) ||
        (line.receiptLines.length > 0 && line.receiptLines.reduce((total, receipt) => total + receipt.physicallyReceivedQty, 0) +
          invoice.resolutions.filter(resolution => resolution.invoiceLineId === line.id).reduce((total, resolution) => total + resolution.quantityResolved, 0) < line.invoiceQuantity),
      receiptLines: undefined,
    })),
  })));
});

purchasesRouter.post("/invoices", requirePermission("purchases.manage"), validateBody(invoiceSchema), async (req, res) => {
  res.status(201).json(await createInvoice({ ...req.body, userId: req.user!.id, canPrice: canSetPrices(req.user!) }));
});

const destinationSchema = z.object({ destinationGodownId: z.number().int().positive() });
purchasesRouter.patch("/invoices/:id/destination", requirePermission("purchases.manage"), validateBody(destinationSchema), async (req, res) => {
  const invoiceId = Number(req.params.id); if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0) throw new AppError("Invalid invoice id");
  const invoice = await prisma.purchaseInvoice.findUnique({ where: { id: invoiceId }, select: { status: true, _count: { select: { receipts: true } } } });
  if (!invoice) throw new AppError("Purchase invoice not found", 404);
  if (invoice.status !== "OPEN" || invoice._count.receipts > 0) throw new AppError("Destination cannot change after goods receipts begin", 409);
  const godown = await prisma.godown.findFirst({ where: { id: req.body.destinationGodownId, isActive: true }, select: { id: true } });
  if (!godown) throw new AppError("Destination godown not found or inactive", 404);
  res.json(await prisma.purchaseInvoice.update({ where: { id: invoiceId, status:"OPEN", receipts:{none:{}} }, data: { destinationGodownId: godown.id }, include: { supplier: true, destinationGodown: true } }));
});

purchasesRouter.get("/invoices/:id/document", requireAnyPermission("purchases.manage", "stock.request"), async (req, res) => {
  const invoiceId = Number(req.params.id); if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0) throw new AppError("Invalid invoice id");
  const invoice = await prisma.purchaseInvoice.findUnique({ where: { id: invoiceId }, select: { destinationGodownId: true, originalDocumentKey: true, originalDocumentName: true, originalDocumentType: true } });
  if (!invoice?.originalDocumentKey) throw new AppError("Original invoice document not found", 404);
  if (!isStockAdmin(req.user!)) {
    if (invoice.destinationGodownId === null) throw new AppError("This invoice is not assigned to one of your godowns", 403);
    await assertAssignedGodown(req.user!, invoice.destinationGodownId);
  }
  const body = await readObject(invoice.originalDocumentKey);
  res.set({ "Content-Type": invoice.originalDocumentType ?? "application/octet-stream", "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(invoice.originalDocumentName ?? "invoice")}`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }).send(body);
});

purchasesRouter.post("/invoices/:id/close", requirePermission("purchases.manage"), validateBody(invoiceClosureSchema), async (req, res) => {
  const invoiceId = Number(req.params.id);
  if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0) return res.status(400).json({ error: "Invalid invoice id" });
  res.json(await closePurchaseInvoice({ invoiceId, userId: req.user!.id, reason: req.body.reason, type: req.body.resolutionType, creditNoteNumber: req.body.creditNoteNumber, creditAmount: req.body.creditAmount }));
});

purchasesRouter.post("/invoices/:id/receipts", requirePermission("stock.request"), validateBody(goodsReceiptSchema), async (req, res) => {
  const invoiceId = Number(req.params.id);
  if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0) return res.status(400).json({ error: "Invalid invoice id" });
  await assertAssignedGodown(req.user!, req.body.godownId);
  res.status(201).json(await submitGoodsReceipt({ ...req.body, invoiceId, userId: req.user!.id }));
});

purchasesRouter.get("/receipts", requireAnyPermission("stock.request", "stock.manage"), async (req, res) => {
  const allowed = isStockAdmin(req.user!) ? null : await visibleGodownIds(req.user!);
  const receipts = await prisma.goodsReceipt.findMany({
    where: allowed === null ? {status:{not:"DRAFT"}} : { godownId: { in: allowed }, submittedById:req.user!.id },
    orderBy: { submittedAt: "desc" },
    include: { correction:{select:{id:true}}, invoice: { include: { supplier: true } }, godown: true, submittedBy: { select: { id: true, name: true } }, decidedBy: { select: { id: true, name: true } }, lines: { include: { invoiceLine: { include: { variant: { include: { product: true } } } } } } },
  });
  res.json(receipts.map((receipt) => ({
    ...receipt,
    invoice: { ...receipt.invoice, extractionData: undefined },
    lines: receipt.lines.map((line) => ({
      ...line, invoiceLine: { ...line.invoiceLine, ...(!line.invoiceLine.variantId && {
        newModel: draftFor(receipt.invoice.extractionData, line.invoiceLineId),
      }) },
    })),
  })));
});

purchasesRouter.post("/receipts/:id/decision", requirePermission("stock.manage"), validateBody(goodsReceiptDecisionSchema), async (req, res) => {
  const receiptId = Number(req.params.id);
  if (!Number.isSafeInteger(receiptId) || receiptId <= 0) return res.status(400).json({ error: "Invalid receipt id" });
  res.json(await decideGoodsReceipt({ ...req.body, receiptId, userId: req.user!.id, canPrice: canSetPrices(req.user!), canManageCatalogue: req.user!.permissions.includes("catalogue.manage") }));
});
