import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../db.js";
import { AppError } from "../../errors.js";
import { requirePermission } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { readObject, saveObject } from "../../storage/imageStorage.js";
import { createInvoice } from "./purchase.service.js";
import { extractPurchaseInvoice } from "./purchaseImport.parser.js";

export const purchaseImportsRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 30 * 1024 * 1024, files: 1 } });

function stockMatchText(value: string) { return value.trim().toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ""); }
function digits(value: string | null | undefined) { return value?.replace(/\D/g, "") ?? ""; }

async function matchLine(supplierId: number | null, line: { description: string | null; supplierProductCode: string | null }) {
  if (/\b(freight|delivery|transport|packing|handling|insurance|installation)\b/i.test(line.description ?? "")) return { lineType: "CHARGE" as const, matchClass: "NON_STOCK_CHARGE" as const, variantId: null };
  if (supplierId && line.supplierProductCode) {
    const mapping = await prisma.supplierProductMapping.findUnique({ where: { supplierId_supplierProductCode: { supplierId, supplierProductCode: line.supplierProductCode } }, select: { variantId: true } });
    if (mapping) return { lineType: "STOCK" as const, matchClass: "EXACT" as const, variantId: mapping.variantId };
  }
  if (line.supplierProductCode) {
    const sku = await prisma.productVariant.findUnique({ where: { sku: line.supplierProductCode }, select: { id: true } });
    if (sku) return { lineType: "STOCK" as const, matchClass: "EXACT" as const, variantId: sku.id };
    const model = await prisma.productVariant.findFirst({ where: { product: { modelCode: { equals: line.supplierProductCode, mode: "insensitive" } } }, select: { id: true } });
    if (model) return { lineType: "STOCK" as const, matchClass: "EXACT" as const, variantId: model.id };
  }
  if (line.description) {
    const normalized = stockMatchText(line.description);
    const products = await prisma.product.findMany({ where: { name: { contains: line.description.trim().slice(0, 80), mode: "insensitive" } }, select: { id: true, variants: { select: { id: true } } }, take: 5 });
    const candidates = products.flatMap((product) => product.variants.map((variant) => ({ product, variant })));
    if (candidates.length === 1 && stockMatchText(line.description).length >= 4) return { lineType: "STOCK" as const, matchClass: "POSSIBLE" as const, variantId: candidates[0]!.variant.id };
    if (normalized.length >= 8 && candidates.length > 0) return { lineType: "STOCK" as const, matchClass: "POSSIBLE" as const, variantId: null };
  }
  return { lineType: "STOCK" as const, matchClass: "UNMATCHED" as const, variantId: null };
}

purchaseImportsRouter.post("/", requirePermission("purchases.manage"), upload.single("file"), async (req, res) => {
  if (!req.file) throw new AppError("Choose a supplier invoice document");
  const file = req.file;
  const extension = path.extname(file.originalname).toLowerCase();
  const safeTypes: Record<string, string> = { ".pdf": "application/pdf", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".tif": "image/tiff", ".tiff": "image/tiff" };
  const sourceType = safeTypes[extension];
  if (!sourceType) throw new AppError("Upload a PDF, JPG, PNG, WebP or TIFF invoice");
  const sourceHash = createHash("sha256").update(file.buffer).digest("hex");
  const existing = await prisma.purchaseInvoiceImport.findFirst({ where: { sourceHash }, orderBy: { uploadedAt: "desc" }, select: { id: true } });
  if (existing) throw new AppError(`This exact invoice file is already in import history (#${existing.id})`, 409);
  const sourceFileKey = `${randomUUID()}-${file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100)}`;
  await saveObject(sourceFileKey, file.buffer, sourceType);
  const batch = await prisma.purchaseInvoiceImport.create({ data: { sourceName: file.originalname, sourceType, sourceHash, sourceFileKey, extractedHeader: {}, uploadedById: req.user!.id } });
  try {
    const extracted = await extractPurchaseInvoice(file.originalname, file.buffer);
    const suppliers = await prisma.supplier.findMany({ where: { isActive: true }, select: { id: true, name: true, email: true, phone: true, gstin: true } });
    const lowerText = extracted.rawText.toLocaleLowerCase();
    const extractedSupplier = extracted.supplier;
    let supplierCandidates = extractedSupplier.gstin ? suppliers.filter((item) => item.gstin?.toUpperCase() === extractedSupplier.gstin) : [];
    let supplierMatchMethod = supplierCandidates.length ? "GSTIN" : null;
    if (supplierCandidates.length === 0 && extractedSupplier.email) {
      supplierCandidates = suppliers.filter((item) => item.email?.trim().toLowerCase() === extractedSupplier.email);
      if (supplierCandidates.length) supplierMatchMethod = "EMAIL";
    }
    if (supplierCandidates.length === 0 && digits(extractedSupplier.phone)) {
      supplierCandidates = suppliers.filter((item) => digits(item.phone) === digits(extractedSupplier.phone));
      if (supplierCandidates.length) supplierMatchMethod = "PHONE";
    }
    if (supplierCandidates.length === 0 && extractedSupplier.name) {
      supplierCandidates = suppliers.filter((item) => stockMatchText(item.name) === stockMatchText(extractedSupplier.name!));
      if (supplierCandidates.length) supplierMatchMethod = "NAME";
    }
    if (supplierCandidates.length === 0 && !extractedSupplier.name && !extractedSupplier.gstin && !extractedSupplier.email && !extractedSupplier.phone) {
      supplierCandidates = suppliers.filter((item) => lowerText.includes(item.name.toLocaleLowerCase()));
      if (supplierCandidates.length) supplierMatchMethod = "NAME_IN_DOCUMENT";
    }
    const supplier = supplierCandidates.length === 1 ? supplierCandidates[0] : null;
    const lines: Prisma.PurchaseInvoiceImportLineCreateManyInput[] = [];
    for (const line of extracted.lines) {
      const match = await matchLine(supplier?.id ?? null, line);
      lines.push({ importId: batch.id, rowNumber: line.rowNumber, rawText: line.rawText, description: line.description, supplierProductCode: line.supplierProductCode, quantity: line.quantity, unitCost: line.unitCost, lineSubtotal: line.lineSubtotal, taxRate: line.taxRate, taxAmount: line.taxAmount, discountAmount: line.discountAmount, lineTotal: line.lineTotal, ...match, reviewedData: { extracted: { description: line.description, supplierProductCode: line.supplierProductCode, quantity: line.quantity, unitCost: line.unitCost, lineSubtotal: line.lineSubtotal, taxRate: line.taxRate, taxAmount: line.taxAmount, discountAmount: line.discountAmount, lineTotal: line.lineTotal }, initialMatchClass: match.matchClass, initialVariantId: match.variantId } } as Prisma.PurchaseInvoiceImportLineCreateManyInput);
    }
    const date = extracted.invoiceDate ? new Date(`${extracted.invoiceDate}T00:00:00.000Z`) : null;
    await prisma.$transaction(async (tx) => {
      if (lines.length) await tx.purchaseInvoiceImportLine.createMany({ data: lines });
      await tx.purchaseInvoiceImport.update({ where: { id: batch.id }, data: {
        rawText: extracted.rawText, extractedHeader: { ocrUsed: extracted.ocrUsed, parsedLineCount: extracted.lines.length, extracted: { supplier: extractedSupplier, supplierId: supplier?.id ?? null, invoiceNumber: extracted.invoiceNumber, invoiceDate: extracted.invoiceDate, subtotal: extracted.subtotal, taxTotal: extracted.taxTotal, discountTotal: extracted.discountTotal, invoiceTotal: extracted.invoiceTotal }, supplierMatch: { status: supplier ? "MATCHED" : supplierCandidates.length > 1 ? "AMBIGUOUS" : "NEW_OR_UNMATCHED", method: supplierMatchMethod, candidateIds: supplierCandidates.map((item) => item.id) }, revisions: [] },
        supplierId: supplier?.id ?? null, invoiceNumber: extracted.invoiceNumber, invoiceDate: date,
        subtotal: extracted.subtotal, taxTotal: extracted.taxTotal, discountTotal: extracted.discountTotal, invoiceTotal: extracted.invoiceTotal,
      } });
    });
    const detail = await prisma.purchaseInvoiceImport.findUniqueOrThrow({ where: { id: batch.id }, include: { lines: { include: { variant: { include: { product: true } } } } } });
    res.status(201).json(detail);
  } catch (error) {
    await prisma.purchaseInvoiceImport.update({ where: { id: batch.id }, data: { status: "FAILED", extractionError: error instanceof Error ? error.message.slice(0, 1000) : "Invoice extraction failed" } });
    throw error;
  }
});

purchaseImportsRouter.get("/", requirePermission("purchases.manage"), async (_req, res) => {
  res.json(await prisma.purchaseInvoiceImport.findMany({ orderBy: { uploadedAt: "desc" }, select: { id: true, sourceName: true, sourceType: true, status: true, supplierId: true, invoiceNumber: true, uploadedAt: true, extractionError: true, importedInvoiceId: true, _count: { select: { lines: true } } } }));
});
purchaseImportsRouter.get("/:id", requirePermission("purchases.manage"), async (req, res) => {
  const id = Number(req.params.id); if (!Number.isSafeInteger(id) || id <= 0) throw new AppError("Invalid invoice import id");
  const batch = await prisma.purchaseInvoiceImport.findUnique({ where: { id }, select: { id: true, sourceName: true, sourceType: true, rawText: true, extractedHeader: true, status: true, extractionError: true, supplierId: true, invoiceNumber: true, invoiceDate: true, subtotal: true, taxTotal: true, discountTotal: true, invoiceTotal: true, destinationGodownId: true, uploadedById: true, uploadedAt: true, reviewedById: true, reviewedAt: true, importedInvoiceId: true, lines: { orderBy: { rowNumber: "asc" }, include: { variant: { include: { product: true } } } } } });
  if (!batch) throw new AppError("Invoice import not found", 404); res.json(batch);
});
purchaseImportsRouter.get("/:id/source", requirePermission("purchases.manage"), async (req, res) => {
  const id = Number(req.params.id); if (!Number.isSafeInteger(id) || id <= 0) throw new AppError("Invalid invoice import id");
  const file = await prisma.purchaseInvoiceImport.findUnique({ where: { id }, select: { sourceFileKey: true, sourceType: true, sourceName: true } });
  if (!file) throw new AppError("Invoice import not found", 404);
  const body = await readObject(file.sourceFileKey);
  res.set({ "Content-Type": file.sourceType, "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.sourceName)}`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }).send(body);
});

const headerSchema = z.object({
  supplierId: z.number().int().positive(), invoiceNumber: z.string().trim().min(1).max(100), invoiceDate: z.string().date().nullable().optional(), destinationGodownId: z.number().int().positive(),
  subtotal: z.string().regex(/^\d+(\.\d{1,2})?$/).nullable().optional(), taxTotal: z.string().regex(/^\d+(\.\d{1,2})?$/).nullable().optional(), discountTotal: z.string().regex(/^\d+(\.\d{1,2})?$/).nullable().optional(), invoiceTotal: z.string().regex(/^\d+(\.\d{1,2})?$/).nullable().optional(),
});
purchaseImportsRouter.patch("/:id", requirePermission("purchases.manage"), validateBody(headerSchema), async (req, res) => {
  const id = Number(req.params.id); const batch = await prisma.purchaseInvoiceImport.findUnique({ where: { id }, select: { status: true, extractedHeader: true, supplierId: true, invoiceNumber: true, invoiceDate: true, subtotal: true, taxTotal: true, discountTotal: true, invoiceTotal: true, destinationGodownId: true } });
  if (!batch) throw new AppError("Invoice import not found", 404);
  if (batch.status !== "REVIEW") throw new AppError("Only an invoice import in review can be edited", 409);
  const data = { ...req.body, ...(req.body.invoiceDate !== undefined && { invoiceDate: req.body.invoiceDate ? new Date(`${req.body.invoiceDate}T00:00:00.000Z`) : null }) };
  const oldMetadata = batch.extractedHeader && typeof batch.extractedHeader === "object" && !Array.isArray(batch.extractedHeader) ? batch.extractedHeader as Record<string, unknown> : {};
  const revisions = Array.isArray(oldMetadata.revisions) ? oldMetadata.revisions : [];
  const revision = { at: new Date().toISOString(), userId: req.user!.id, before: { supplierId: batch.supplierId, invoiceNumber: batch.invoiceNumber, invoiceDate: batch.invoiceDate?.toISOString() ?? null, subtotal: batch.subtotal?.toString() ?? null, taxTotal: batch.taxTotal?.toString() ?? null, discountTotal: batch.discountTotal?.toString() ?? null, invoiceTotal: batch.invoiceTotal?.toString() ?? null, destinationGodownId: batch.destinationGodownId }, after: { supplierId: req.body.supplierId, invoiceNumber: req.body.invoiceNumber, invoiceDate: req.body.invoiceDate ?? null, subtotal: req.body.subtotal ?? null, taxTotal: req.body.taxTotal ?? null, discountTotal: req.body.discountTotal ?? null, invoiceTotal: req.body.invoiceTotal ?? null, destinationGodownId: req.body.destinationGodownId } };
  res.json(await prisma.purchaseInvoiceImport.update({ where: { id }, data: { ...data, extractedHeader: { ...oldMetadata, revisions: [...revisions, revision] } } }));
});

const lineSchema = z.object({
  lineType: z.enum(["STOCK", "CHARGE"]), matchClass: z.enum(["EXACT", "POSSIBLE", "UNMATCHED", "NON_STOCK_CHARGE"]),
  variantId: z.number().int().positive().nullable(), description: z.string().trim().max(500).nullable(), supplierProductCode: z.string().trim().max(120).nullable(),
  quantity: z.number().int().nonnegative().nullable(), unitCost: z.string().regex(/^\d+(\.\d{1,2})?$/).nullable(), lineSubtotal: z.string().regex(/^\d+(\.\d{1,2})?$/).nullable(), taxRate: z.string().regex(/^\d+(\.\d{1,4})?$/).nullable(), taxAmount: z.string().regex(/^\d+(\.\d{1,2})?$/).nullable(), discountAmount: z.string().regex(/^\d+(\.\d{1,2})?$/).nullable(), lineTotal: z.string().regex(/^\d+(\.\d{1,2})?$/).nullable(),
});
const newLineSchema = z.object({
  lineType: z.enum(["STOCK", "CHARGE"]), matchClass: z.enum(["EXACT", "POSSIBLE", "UNMATCHED", "NON_STOCK_CHARGE"]),
  variantId: z.number().int().positive().nullable().default(null), description: z.string().trim().max(500).nullable().default(null), supplierProductCode: z.string().trim().max(120).nullable().default(null),
  quantity: z.number().int().nonnegative().nullable().default(null), unitCost: z.string().regex(/^\d+(\.\d{1,2})?$/).nullable().default(null), lineSubtotal: z.string().regex(/^\d+(\.\d{1,2})?$/).nullable().default(null), taxRate: z.string().regex(/^\d+(\.\d{1,4})?$/).nullable().default(null), taxAmount: z.string().regex(/^\d+(\.\d{1,2})?$/).nullable().default(null), discountAmount: z.string().regex(/^\d+(\.\d{1,2})?$/).nullable().default(null), lineTotal: z.string().regex(/^\d+(\.\d{1,2})?$/).nullable().default(null),
});
purchaseImportsRouter.post("/:id/lines", requirePermission("purchases.manage"), validateBody(newLineSchema), async (req, res) => {
  const importId = Number(req.params.id);
  const batch = await prisma.purchaseInvoiceImport.findUnique({ where: { id: importId }, select: { status: true } });
  if (!batch) throw new AppError("Invoice import not found", 404);
  if (batch.status !== "REVIEW") throw new AppError("Only invoice imports in review can be edited", 409);
  if (req.body.lineType === "STOCK" && req.body.matchClass === "NON_STOCK_CHARGE") throw new AppError("Stock lines cannot be non-stock charges");
  if (req.body.lineType === "CHARGE" && (req.body.variantId !== null || req.body.matchClass !== "NON_STOCK_CHARGE")) throw new AppError("Charges cannot be linked to stock variants");
  const prior = await prisma.purchaseInvoiceImportLine.aggregate({ where: { importId }, _max: { rowNumber: true } });
  const line = await prisma.purchaseInvoiceImportLine.create({ data: { ...req.body, importId, rowNumber: (prior._max.rowNumber ?? 0) + 1, rawText: "Manually added during import review", reviewedData: { manuallyAdded: true } } });
  res.status(201).json(line);
});
purchaseImportsRouter.patch("/:id/lines/:lineId", requirePermission("purchases.manage"), validateBody(lineSchema), async (req, res) => {
  const importId = Number(req.params.id), lineId = Number(req.params.lineId);
  const line = await prisma.purchaseInvoiceImportLine.findFirst({ where: { id: lineId, importId }, include: { importBatch: { select: { status: true } } } });
  if (!line) throw new AppError("Invoice import line not found", 404);
  if (line.importBatch.status !== "REVIEW") throw new AppError("Only invoice lines in review can be edited", 409);
  if (req.body.lineType === "STOCK" && (!req.body.variantId || !req.body.quantity || req.body.quantity <= 0)) throw new AppError("Stock lines need a matched variant and positive quantity");
  if (req.body.lineType === "STOCK" && req.body.matchClass === "NON_STOCK_CHARGE") throw new AppError("Stock lines cannot use the non-stock charge classification");
  if (req.body.lineType === "CHARGE" && req.body.variantId !== null) throw new AppError("Charges cannot be linked to inventory variants");
  if (req.body.lineType === "CHARGE" && req.body.matchClass !== "NON_STOCK_CHARGE") throw new AppError("Non-stock charges must use the non-stock charge classification");
  const previous = line.reviewedData && typeof line.reviewedData === "object" && !Array.isArray(line.reviewedData) ? line.reviewedData as Record<string, unknown> : {};
  const history = Array.isArray(previous.history) ? previous.history : [];
  const reviewedData = {
    ...previous,
    history: [...history, {
      at: new Date().toISOString(), userId: req.user!.id,
      before: { lineType: line.lineType, matchClass: line.matchClass, variantId: line.variantId, description: line.description, supplierProductCode: line.supplierProductCode, quantity: line.quantity, unitCost: line.unitCost?.toString() ?? null, lineSubtotal: line.lineSubtotal?.toString() ?? null, taxRate: line.taxRate?.toString() ?? null, taxAmount: line.taxAmount?.toString() ?? null, discountAmount: line.discountAmount?.toString() ?? null, lineTotal: line.lineTotal?.toString() ?? null },
      after: req.body,
    }],
  } as never;
  res.json(await prisma.purchaseInvoiceImportLine.update({ where: { id: lineId }, data: { ...req.body, reviewedData } }));
});

purchaseImportsRouter.post("/:id/approve", requirePermission("purchases.manage"), async (req, res) => {
  const id = Number(req.params.id); const batch = await prisma.purchaseInvoiceImport.findUnique({ where: { id }, include: { lines: { orderBy: { rowNumber: "asc" } } } });
  if (!batch) throw new AppError("Invoice import not found", 404);
  if (batch.status !== "REVIEW") throw new AppError("This invoice import has already been decided", 409);
  if (!batch.supplierId || !batch.invoiceNumber || !batch.destinationGodownId) throw new AppError("Review supplier, invoice number and destination godown first");
  if (!batch.lines.length) throw new AppError("Add at least one invoice line before approval");
  for (const line of batch.lines) if (line.lineType === "STOCK" && (!line.variantId || !line.quantity || line.quantity <= 0 || line.matchClass === "POSSIBLE" || line.matchClass === "UNMATCHED")) throw new AppError(`Line ${line.rowNumber} needs a manually confirmed catalogue match and positive quantity`);
  const invoice = await createInvoice({
    userId: req.user!.id, supplierId: batch.supplierId, invoiceNumber: batch.invoiceNumber, ...(batch.invoiceDate && { invoiceDate: batch.invoiceDate.toISOString().slice(0, 10) }), destinationGodownId: batch.destinationGodownId,
    ...(batch.subtotal && { subtotal: batch.subtotal.toString() }), ...(batch.taxTotal && { taxTotal: batch.taxTotal.toString() }), ...(batch.discountTotal && { discountTotal: batch.discountTotal.toString() }), ...(batch.invoiceTotal && { invoiceTotal: batch.invoiceTotal.toString() }),
    originalDocumentKey: batch.sourceFileKey, originalDocumentName: batch.sourceName, originalDocumentType: batch.sourceType,
    extractionData: batch.extractedHeader, sourceImportId: batch.id,
    lines: batch.lines.map((line) => ({ lineType: line.lineType, ...(line.variantId !== null && { variantId: line.variantId }), ...(line.description !== null && { description: line.description }), ...(line.supplierProductCode !== null && { supplierProductCode: line.supplierProductCode }), invoiceQuantity: line.quantity ?? 0, ...(line.unitCost && { unitCost: line.unitCost.toString() }), ...(line.lineSubtotal && { lineSubtotal: line.lineSubtotal.toString() }), ...(line.taxRate && { taxRate: line.taxRate.toString() }), ...(line.taxAmount && { taxAmount: line.taxAmount.toString() }), ...(line.discountAmount && { discountAmount: line.discountAmount.toString() }), ...(line.lineTotal && { lineTotal: line.lineTotal.toString() }) })),
  });
  res.status(201).json(invoice);
});

purchaseImportsRouter.post("/:id/reject", requirePermission("purchases.manage"), async (req, res) => {
  const id = Number(req.params.id); const reason = z.object({ reason: z.string().trim().min(1).max(1000) }).parse(req.body).reason;
  const batch = await prisma.purchaseInvoiceImport.findUnique({ where: { id }, select: { status: true } });
  if (!batch) throw new AppError("Invoice import not found", 404);
  if (batch.status !== "REVIEW") throw new AppError("This invoice import has already been decided", 409);
  res.json(await prisma.purchaseInvoiceImport.update({ where: { id }, data: { status: "REJECTED", extractionError: reason, reviewedById: req.user!.id, reviewedAt: new Date() } }));
});
