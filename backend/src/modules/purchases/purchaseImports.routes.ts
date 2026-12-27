import { sellingPrice } from "./purchase.schemas.js";
import { invoiceModel } from "./invoiceModels.js";
import { invoiceIndex } from "./invoiceMatching.js";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../db.js";
import { AppError } from "../../errors.js";
import { canSetPrices, requirePermission } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { readObject, saveObject } from "../../storage/imageStorage.js";
import { createInvoice } from "./purchase.service.js";
import { download, readQuantities, normal, sheetVariantIds } from "../spreadsheets.js";
import { removeObject } from "../../storage/imageStorage.js";
import sharp from "sharp";
import { extractPurchaseInvoice, type ExtractedPurchaseInvoice } from "./purchaseImport.parser.js";

export const purchaseImportsRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 30 * 1024 * 1024, files: 2 } });

purchaseImportsRouter.get("/template", requirePermission("purchases.manage"), (_req, res) =>
  download(res, "invoice"),
);

async function documentType(file: Express.Multer.File) {
  if (file.buffer.subarray(0, 5).toString() === "%PDF-") return "application/pdf";
  const meta = await sharp(file.buffer)
    .metadata()
    .catch(() => null);
  if (!meta || !["jpeg", "png", "webp", "tiff"].includes(meta.format))
    throw new AppError("Choose a PDF or invoice photo");
  return "image/" + meta.format;
}

purchaseImportsRouter.post(
  "/",
  requirePermission("purchases.manage"),
  upload.fields([
    { name: "file", maxCount: 1 },
    { name: "document", maxCount: 1 },
  ]),
  async (req, res) => {
    const files = req.files as Record<string, Express.Multer.File[]>;
    const file = files?.file?.[0];
    if (!file) throw new AppError("Choose a spreadsheet or invoice document");
    const ext = path.extname(file.originalname).toLowerCase();
    const sheet = [".csv", ".xlsx"].includes(ext);
    const original = files.document?.[0];
    if (original && !sheet) throw new AppError("Attach one original document");
    const sourceType = sheet
      ? ext === ".csv"
        ? "text/csv"
        : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      : await documentType(file);
    const document = original
      ? { key: randomUUID(), name: original.originalname, type: await documentType(original) }
      : null;
    const sourceHash = createHash("sha256")
      .update(file.buffer)
      .update(original?.buffer ?? "")
      .digest("hex");
    const existing = await prisma.purchaseInvoiceImport.findFirst({
      where: { sourceHash, status: "REVIEW" },
    });
    if (existing) return res.json({ id: existing.id, status: existing.status });
    if (
      !sheet &&
      (await prisma.purchaseInvoiceImport.findFirst({ where: { sourceHash, status: "IMPORTED" } }))
    )
      throw new AppError("This file has already been approved. Check invoice history.", 409);
    const input = sheet ? await readQuantities(file, "invoice") : [];
    if (input.length > 500) throw new AppError("Use up to 500 lines per invoice");
    let extracted: ExtractedPurchaseInvoice | undefined;
    let extractionError: string | null = null;
    if (!sheet) {
      try {
        extracted = await extractPurchaseInvoice(sourceType, file.buffer);
        if (extracted.lines.length > 500) throw new AppError("Use up to 500 lines per invoice");
        if (!extracted.lines.length)
          extractionError = "We could not read product rows. Check the original and add each item below.";
      } catch (error) {
        if (error instanceof AppError && error.status === 429) throw error;
        extracted = undefined;
        extractionError =
          "We could not read this file. Check the original or choose a clearer copy. You can enter items below.";
      }
    }
    const seller = extracted?.supplier;
    let supplierId: number | null = null;
    if (seller?.gstin || seller?.name) {
      const suppliers = await prisma.supplier.findMany({
        where: { isActive: true },
        select: { id: true, name: true, gstin: true },
      });
      const matches = suppliers.filter((s) =>
        seller.gstin && s.gstin
          ? normal(s.gstin) === normal(seller.gstin)
          : seller.name && normal(s.name) === normal(seller.name),
      );
      if (matches.length === 1) supplierId = matches[0]!.id;
    }
    const variants = input.length ? await prisma.productVariant.findMany({
      where: { id: { in: await sheetVariantIds(prisma, input) }, isActive: true, product: { isActive: true } },
      select: { id: true, sku: true },
    }) : [];
    const bySku = new Map<string, number | null>();
    for (const v of variants) bySku.set(normal(v.sku), bySku.has(normal(v.sku)) ? null : v.id);
    const lines: Prisma.PurchaseInvoiceImportLineCreateManyImportBatchInput[] = input.map(
      ({ rowNumber, sku, quantity, error, data }) => {
        const rates = [data["unit cost"], data.rate, data["purchase rate"], data["unit price"], data.price, data["cost price"]]
          .filter((value): value is string => !!value).map(value => value.trim().replace(/^(?:₹|Rs\.?|INR)\s*/i, "").replace(/(?<=\d),(?=\d\d(?:\d)?(?:,|\.|$))/g, ""));
        if (rates.some(r => Number(r) !== Number(rates[0])))
          throw new AppError("Row " + rowNumber + ": Check the purchase rate columns");
        const unitCost = rates[0] || null;
        if (error || !quantity || (unitCost && !/^\d{1,10}(\.\d{1,2})?$/.test(unitCost)))
          throw new AppError("Row " + rowNumber + ": " + (error || "Check quantity and unit cost"));
        const variantId = bySku.get(normal(sku)) ?? null;
        return {
          rowNumber,
          rawText: JSON.stringify(data),
          supplierProductCode: sku || null,
          quantity,
          unitCost,
          description: data.description || null,
          variantId,
          matchClass: variantId ? ("EXACT" as const) : ("UNMATCHED" as const),
        };
      },
    );
    // Spreadsheet descriptions use the same review-only suggestions as printed invoices.
    const unnamedCodes = lines.filter(l => !l.supplierProductCode);
    const descriptions = unnamedCodes.map(line => ({ supplierProductCode: null, description: line.description ?? null }));
    const candidates = extracted?.lines ?? descriptions;
    if (candidates.length) {
      const mappings = supplierId
        ? await prisma.supplierProductMapping.findMany({ where: { supplierId } })
        : [];
      const { add, match } = invoiceIndex(mappings, candidates);
      let after = 0;
      for (;;) {
        const page = await prisma.productVariant.findMany({
          where: { id: { gt: after }, isActive: true, product: { isActive: true } },
          orderBy: { id: "asc" }, take: 500,
          select: {
            id: true, sku: true, colour: true, colourCode: true, size: true,
            product: { select: { name: true, modelCode: true, brand: { select: { name: true } } } },
          },
        });
        page.forEach(add);
        if (page.length < 500) break;
        after = page[page.length - 1]!.id;
      }
      if (extracted) {
        for (const line of extracted.lines) lines.push({ ...line, ...match(line, extracted.ocrUsed) });
      } else {
        unnamedCodes.forEach((line, i) => Object.assign(line, match(descriptions[i]!, false)));
      }
    }
    const sourceFileKey = (sheet ? "local-sheet-" : "") + randomUUID();
    await saveObject(sourceFileKey, file.buffer, sourceType);
    try {
      if (original && document) await saveObject(document.key, original.buffer, document.type);
      const batch = await prisma.purchaseInvoiceImport.create({
        data: {
          sourceFileKey,
          sourceName: file.originalname,
          sourceHash,
          sourceType,
          uploadedById: req.user!.id,
          supplierId,
          extractionError,
          invoiceNumber: extracted?.invoiceNumber ?? null,
          invoiceDate: extracted?.invoiceDate ? new Date(extracted.invoiceDate) : null,
          rawText: extracted?.rawText ?? null,
          subtotal: extracted?.subtotal ?? null,
          taxTotal: extracted?.taxTotal ?? null,
          discountTotal: extracted?.discountTotal ?? null,
          invoiceTotal: extracted?.invoiceTotal ?? null,
          extractedHeader: {
            document,
            revisions: [],
            ...(extracted && {
              extracted: {
                supplier: extracted.supplier,
                references: extracted.references,
                printedQuantity: extracted.printedQuantity,
                ocrUsed: extracted.ocrUsed,
                checkRates: extracted.ocrUsed && /\bRate\b/i.test(extracted.rawText),
              },
            }),
          },
          lines: { createMany: { data: lines } },
        },
        include: { lines: { include: { variant: { include: { product: true } } } } },
      });
      res.status(201).json(batch);
    } catch (error) {
      await removeObject(sourceFileKey);
      if (document) await removeObject(document.key);
      throw error;
    }
  },
);

purchaseImportsRouter.get("/", requirePermission("purchases.manage"), async (_req, res) => {
  res.json(
    await prisma.purchaseInvoiceImport.findMany({
      orderBy: { uploadedAt: "desc" },
      select: {
        id: true,
        sourceName: true,
        sourceType: true,
        status: true,
        supplierId: true,
        invoiceNumber: true,
        uploadedAt: true,
        extractionError: true,
        importedInvoiceId: true,
        _count: { select: { lines: true } },
      },
    }),
  );
});
purchaseImportsRouter.get("/:id", requirePermission("purchases.manage"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new AppError("Invalid invoice import id");
  const batch = await prisma.purchaseInvoiceImport.findUnique({
    where: { id },
    select: {
      id: true,
      sourceName: true,
      sourceType: true,
      rawText: true,
      extractedHeader: true,
      status: true,
      extractionError: true,
      supplierId: true,
      invoiceNumber: true,
      invoiceDate: true,
      subtotal: true,
      taxTotal: true,
      discountTotal: true,
      invoiceTotal: true,
      destinationGodownId: true,
      uploadedById: true,
      uploadedAt: true,
      reviewedById: true,
      reviewedAt: true,
      importedInvoiceId: true,
      lines: { orderBy: { rowNumber: "asc" }, include: { variant: { include: { product: true } } } },
    },
  });
  if (!batch) throw new AppError("Invoice import not found", 404);
  res.json(batch);
});
purchaseImportsRouter.get("/:id/source", requirePermission("purchases.manage"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new AppError("Invalid invoice import id");
  const file = await prisma.purchaseInvoiceImport.findUnique({
    where: { id },
    select: { sourceFileKey: true, sourceType: true, sourceName: true, extractedHeader: true },
  });
  if (!file) throw new AppError("Invoice import not found", 404);
  const document = (file.extractedHeader as { document?: { key: string; name: string; type: string } } | null)
    ?.document;
  if (req.query.attachment === "1" && document) {
    file.sourceFileKey = document.key;
    file.sourceName = document.name;
    file.sourceType = document.type;
  }
  const body = await readObject(file.sourceFileKey);
  res
    .set({
      "Content-Type": file.sourceType,
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.sourceName)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    })
    .send(body);
});

const headerSchema = z.object({
  reviewedQuantity: z.number().int().positive().max(2147483647).optional(),
  supplierId: z.number().int().positive(),
  invoiceNumber: z.string().trim().min(1).max(100),
  invoiceDate: z.string().date().nullable().optional(),
  destinationGodownId: z.number().int().positive(),
  subtotal: z
    .string()
    .regex(/^\d+(\.\d{1,2})?$/)
    .nullable()
    .optional(),
  taxTotal: z
    .string()
    .regex(/^\d+(\.\d{1,2})?$/)
    .nullable()
    .optional(),
  discountTotal: z
    .string()
    .regex(/^\d+(\.\d{1,2})?$/)
    .nullable()
    .optional(),
  invoiceTotal: z
    .string()
    .regex(/^\d+(\.\d{1,2})?$/)
    .nullable()
    .optional(),
});
purchaseImportsRouter.patch(
  "/:id",
  requirePermission("purchases.manage"),
  validateBody(
    headerSchema.extend({
      supplierId: headerSchema.shape.supplierId.nullable(),
      destinationGodownId: headerSchema.shape.destinationGodownId.nullable(),
      invoiceNumber: headerSchema.shape.invoiceNumber.nullable(),
    }),
  ),
  async (req, res) => {
    const id = Number(req.params.id);
    const batch = await prisma.purchaseInvoiceImport.findUnique({
      where: { id },
      select: {
        status: true,
        extractedHeader: true,
        supplierId: true,
        invoiceNumber: true,
        invoiceDate: true,
        subtotal: true,
        taxTotal: true,
        discountTotal: true,
        invoiceTotal: true,
        destinationGodownId: true,
      },
    });
    if (!batch) throw new AppError("Invoice import not found", 404);
    if (batch.status !== "REVIEW") throw new AppError("Only an invoice import in review can be edited", 409);
    const {reviewedQuantity, ...fields} = req.body;
    const data = {
      ...fields,
      ...(req.body.invoiceDate !== undefined && {
        invoiceDate: req.body.invoiceDate ? new Date(`${req.body.invoiceDate}T00:00:00.000Z`) : null,
      }),
    };
    const oldMetadata =
      batch.extractedHeader &&
      typeof batch.extractedHeader === "object" &&
      !Array.isArray(batch.extractedHeader)
        ? (batch.extractedHeader as Record<string, unknown>)
        : {};
    const revisions = Array.isArray(oldMetadata.revisions) ? oldMetadata.revisions : [];
    const revision = {
      at: new Date().toISOString(),
      userId: req.user!.id,
      before: {
        reviewedQuantity: oldMetadata.reviewedQuantity ?? null,
        supplierId: batch.supplierId,
        invoiceNumber: batch.invoiceNumber,
        invoiceDate: batch.invoiceDate?.toISOString() ?? null,
        subtotal: batch.subtotal?.toString() ?? null,
        taxTotal: batch.taxTotal?.toString() ?? null,
        discountTotal: batch.discountTotal?.toString() ?? null,
        invoiceTotal: batch.invoiceTotal?.toString() ?? null,
        destinationGodownId: batch.destinationGodownId,
      },
      after: {
        reviewedQuantity: reviewedQuantity ?? oldMetadata.reviewedQuantity ?? null,
        supplierId: req.body.supplierId,
        invoiceNumber: req.body.invoiceNumber,
        invoiceDate: req.body.invoiceDate ?? null,
        subtotal: req.body.subtotal ?? null,
        taxTotal: req.body.taxTotal ?? null,
        discountTotal: req.body.discountTotal ?? null,
        invoiceTotal: req.body.invoiceTotal ?? null,
        destinationGodownId: req.body.destinationGodownId,
      },
    };
    res.json(
      await prisma.purchaseInvoiceImport.update({
        where: { id, status: "REVIEW" },
        data: { ...data, extractedHeader: { ...oldMetadata, ...(reviewedQuantity !== undefined && {reviewedQuantity}), revisions: [...revisions, revision] } },
      }),
    );
  },
);

const lineSchema = z.object({
  sellingPrice: sellingPrice.nullable().optional(),
  newModel: invoiceModel.nullable().optional(),
  skipped: z.boolean().optional(),
  draft: z.boolean().optional(),
  lineType: z.enum(["STOCK", "CHARGE"]),
  matchClass: z.enum(["EXACT", "POSSIBLE", "UNMATCHED", "NON_STOCK_CHARGE"]),
  variantId: z.number().int().positive().nullable(),
  description: z.string().trim().max(500).nullable(),
  supplierProductCode: z.string().trim().max(120).nullable(),
  quantity: z.number().int().nonnegative().max(2147483647).nullable(),
  unitCost: z
    .string()
    .regex(/^\d+(\.\d{1,2})?$/)
    .nullable(),
  lineSubtotal: z
    .string()
    .regex(/^\d+(\.\d{1,2})?$/)
    .nullable(),
  taxRate: z
    .string()
    .regex(/^\d+(\.\d{1,4})?$/)
    .nullable(),
  taxAmount: z
    .string()
    .regex(/^\d+(\.\d{1,2})?$/)
    .nullable(),
  discountAmount: z
    .string()
    .regex(/^\d+(\.\d{1,2})?$/)
    .nullable(),
  lineTotal: z
    .string()
    .regex(/^\d+(\.\d{1,2})?$/)
    .nullable(),
});
const newLineSchema = z.object({
  lineType: z.enum(["STOCK", "CHARGE"]),
  matchClass: z.enum(["EXACT", "POSSIBLE", "UNMATCHED", "NON_STOCK_CHARGE"]),
  variantId: z.number().int().positive().nullable().default(null),
  description: z.string().trim().max(500).nullable().default(null),
  supplierProductCode: z.string().trim().max(120).nullable().default(null),
  quantity: z.number().int().nonnegative().max(2147483647).nullable().default(null),
  unitCost: z
    .string()
    .regex(/^\d+(\.\d{1,2})?$/)
    .nullable()
    .default(null),
  lineSubtotal: z
    .string()
    .regex(/^\d+(\.\d{1,2})?$/)
    .nullable()
    .default(null),
  taxRate: z
    .string()
    .regex(/^\d+(\.\d{1,4})?$/)
    .nullable()
    .default(null),
  taxAmount: z
    .string()
    .regex(/^\d+(\.\d{1,2})?$/)
    .nullable()
    .default(null),
  discountAmount: z
    .string()
    .regex(/^\d+(\.\d{1,2})?$/)
    .nullable()
    .default(null),
  lineTotal: z
    .string()
    .regex(/^\d+(\.\d{1,2})?$/)
    .nullable()
    .default(null),
});
purchaseImportsRouter.post(
  "/:id/lines",
  requirePermission("purchases.manage"),
  validateBody(newLineSchema),
  async (req, res) => {
    const importId = Number(req.params.id);
    const batch = await prisma.purchaseInvoiceImport.findUnique({
      where: { id: importId },
      select: { status: true },
    });
    if (!batch) throw new AppError("Invoice import not found", 404);
    if (batch.status !== "REVIEW") throw new AppError("Only invoice imports in review can be edited", 409);
    if (req.body.lineType === "STOCK" && req.body.matchClass === "NON_STOCK_CHARGE")
      throw new AppError("Stock lines cannot be non-stock charges");
    if (
      req.body.lineType === "CHARGE" &&
      (req.body.variantId !== null || req.body.matchClass !== "NON_STOCK_CHARGE")
    )
      throw new AppError("Charges cannot be linked to stock variants");
    if ((await prisma.purchaseInvoiceImportLine.count({ where: { importId } })) >= 500)
      throw new AppError("Use up to 500 lines per invoice");
    const prior = await prisma.purchaseInvoiceImportLine.aggregate({
      where: { importId },
      _max: { rowNumber: true },
    });
    const line = await prisma.purchaseInvoiceImportLine.create({
      data: {
        ...req.body,
        importId,
        rowNumber: (prior._max.rowNumber ?? 0) + 1,
        rawText: "Manually added during import review",
        reviewedData: { manuallyAdded: true },
      },
    });
    res.status(201).json(line);
  },
);
purchaseImportsRouter.patch(
  "/:id/lines/:lineId",
  requirePermission("purchases.manage"),
  validateBody(lineSchema),
  async (req, res) => {
    const importId = Number(req.params.id),
      lineId = Number(req.params.lineId);
    const line = await prisma.purchaseInvoiceImportLine.findFirst({
      where: { id: lineId, importId },
      include: { importBatch: { select: { status: true } } },
    });
    if (!line) throw new AppError("Invoice import line not found", 404);
    if (line.importBatch.status !== "REVIEW")
      throw new AppError("Only invoice lines in review can be edited", 409);
    const { skipped = false, draft = false, newModel = null, sellingPrice: price = null, ...lineData } = req.body;
    if (price && !canSetPrices(req.user!)) throw new AppError("Only Admin can set prices", 403);
    if (price && lineData.lineType !== "STOCK") throw new AppError("Charges cannot have a selling price");
    if (newModel && !req.user!.permissions.includes("catalogue.manage"))
      throw new AppError("Catalogue permission is required to propose a new model", 403);
    if (newModel && (lineData.lineType !== "STOCK" || lineData.variantId !== null || lineData.matchClass !== "UNMATCHED"))
      throw new AppError("Choose an existing variant or propose a new model.");
    if (
      !draft &&
      !skipped &&
      req.body.lineType === "STOCK" &&
      ((!req.body.variantId && !newModel) || !req.body.quantity || req.body.quantity <= 0)
    )
      throw new AppError("Stock lines need a matched variant and positive quantity");
    if (req.body.lineType === "STOCK" && req.body.matchClass === "NON_STOCK_CHARGE")
      throw new AppError("Stock lines cannot use the non-stock charge classification");
    if (req.body.lineType === "CHARGE" && req.body.variantId !== null)
      throw new AppError("Charges cannot be linked to inventory variants");
    if (req.body.lineType === "CHARGE" && req.body.matchClass !== "NON_STOCK_CHARGE")
      throw new AppError("Non-stock charges must use the non-stock charge classification");
    const previous =
      line.reviewedData && typeof line.reviewedData === "object" && !Array.isArray(line.reviewedData)
        ? (line.reviewedData as Record<string, unknown>)
        : {};
    const history = Array.isArray(previous.history) ? previous.history : [];
    const reviewedData = {
      ...previous,
      sellingPrice: price,
      newModel,
      skipped,
      history: [
        ...history,
        {
          at: new Date().toISOString(),
          userId: req.user!.id,
          before: {
            sellingPrice: previous.sellingPrice ?? null,
            lineType: line.lineType,
            matchClass: line.matchClass,
            variantId: line.variantId,
            description: line.description,
            supplierProductCode: line.supplierProductCode,
            quantity: line.quantity,
            unitCost: line.unitCost?.toString() ?? null,
            lineSubtotal: line.lineSubtotal?.toString() ?? null,
            taxRate: line.taxRate?.toString() ?? null,
            taxAmount: line.taxAmount?.toString() ?? null,
            discountAmount: line.discountAmount?.toString() ?? null,
            lineTotal: line.lineTotal?.toString() ?? null,
          },
          after: req.body,
        },
      ],
    } as never;
    res.json(
      await prisma.purchaseInvoiceImportLine.update({
        where: { id: lineId, importBatch: { status: "REVIEW" } },
        data: { ...lineData, reviewedData },
      }),
    );
  },
);

purchaseImportsRouter.post("/:id/approve", requirePermission("purchases.manage"), async (req, res) => {
  const id = Number(req.params.id);
  const batch = await prisma.purchaseInvoiceImport.findUnique({
    where: { id },
    include: { lines: { orderBy: { rowNumber: "asc" } } },
  });
  if (!batch) throw new AppError("Invoice import not found", 404);
  if (batch.status !== "REVIEW") throw new AppError("This invoice import has already been decided", 409);
  if (!batch.supplierId || !batch.invoiceNumber || !batch.destinationGodownId)
    throw new AppError("Review supplier, invoice number and destination godown first");
  batch.lines = batch.lines.filter((line) => !(line.reviewedData as { skipped?: boolean } | null)?.skipped);
  if (!batch.lines.some((line) => line.lineType === "STOCK"))
    throw new AppError("Include at least one product to receive");
  const header = batch.extractedHeader as {
    reviewedQuantity?: number;
    extracted?: { printedQuantity?: number | null; checkRates?: boolean; ocrUsed?: boolean };
  } | null;
  const expected = header?.reviewedQuantity ?? header?.extracted?.printedQuantity;
  const goods = batch.lines.filter(line => line.lineType === "STOCK");
  const pieces = goods.reduce((sum,line) => sum + (line.quantity ?? 0), 0);
  if (expected != null && pieces !== expected)
    throw new AppError("The item quantities do not match the total pieces on the bill.");
  if (header?.extracted?.checkRates && goods.some(line => line.unitCost === null))
    throw new AppError("Enter the missing purchase rates from the bill.");
  if (header?.extracted?.ocrUsed) {
    for (const line of goods) {
      if (!line.quantity || !line.unitCost || !line.lineSubtotal) continue;
      const difference = line.unitCost.times(line.quantity).minus(line.discountAmount ?? 0).minus(line.lineSubtotal);
      if (difference.abs().gt(1))
        throw new AppError(`Check the quantity, rate and discount on item ${line.rowNumber}.`);
    }
  }
  const proposed = new Map<number, z.infer<typeof invoiceModel>>();
  for (const line of batch.lines) {
    if (line.lineType !== "STOCK") continue;
    const model = invoiceModel.safeParse((line.reviewedData as { newModel?: unknown } | null)?.newModel);
    if (model.success && !line.variantId && line.matchClass === "UNMATCHED") {
      if (!req.user!.permissions.includes("catalogue.manage"))
        throw new AppError("Catalogue permission is required for new models", 403);
      proposed.set(line.id, model.data);
    }
    if (!line.quantity || line.quantity <= 0 || (!proposed.has(line.id) && (!line.variantId || line.matchClass !== "EXACT")))
      throw new AppError(
        `Line ${line.rowNumber} needs a confirmed existing variant or a reviewed new model and positive quantity`,
      );
  }
  const attachment = (
    batch.extractedHeader as { document?: { key: string; name: string; type: string } } | null
  )?.document;
  const invoice = await createInvoice({
    userId: req.user!.id,
    canPrice: canSetPrices(req.user!),
    supplierId: batch.supplierId,
    invoiceNumber: batch.invoiceNumber,
    ...(batch.invoiceDate && { invoiceDate: batch.invoiceDate.toISOString().slice(0, 10) }),
    destinationGodownId: batch.destinationGodownId,
    ...(batch.subtotal && { subtotal: batch.subtotal.toString() }),
    ...(batch.taxTotal && { taxTotal: batch.taxTotal.toString() }),
    ...(batch.discountTotal && { discountTotal: batch.discountTotal.toString() }),
    ...(batch.invoiceTotal && { invoiceTotal: batch.invoiceTotal.toString() }),
    originalDocumentKey: attachment?.key ?? batch.sourceFileKey,
    originalDocumentName: attachment?.name ?? batch.sourceName,
    originalDocumentType: attachment?.type ?? batch.sourceType,
    extractionData: batch.extractedHeader,
    sourceImportId: batch.id,
    lines: batch.lines.map((line) => ({
      lineType: line.lineType,
      ...(line.variantId !== null && { variantId: line.variantId }),
      ...(proposed.has(line.id) && { newModel: proposed.get(line.id)! }),
      ...((line.description || proposed.has(line.id)) && { description: line.description || proposed.get(line.id)!.name }),
      ...(line.supplierProductCode !== null && { supplierProductCode: line.supplierProductCode }),
      invoiceQuantity: line.quantity ?? 0,
      ...(line.lineType === "STOCK" && (line.reviewedData as {sellingPrice?:string} | null)?.sellingPrice && {
        sellingPrice: sellingPrice.parse((line.reviewedData as {sellingPrice:string}).sellingPrice),
      }),
      ...(line.unitCost && { unitCost: line.unitCost.toString() }),
      ...(line.lineSubtotal && { lineSubtotal: line.lineSubtotal.toString() }),
      ...(line.taxRate && { taxRate: line.taxRate.toString() }),
      ...(line.taxAmount && { taxAmount: line.taxAmount.toString() }),
      ...(line.discountAmount && { discountAmount: line.discountAmount.toString() }),
      ...(line.lineTotal && { lineTotal: line.lineTotal.toString() }),
    })),
  });
  res.status(201).json(invoice);
});

purchaseImportsRouter.post("/:id/reject", requirePermission("purchases.manage"), async (req, res) => {
  const id = Number(req.params.id);
  const reason = z.object({ reason: z.string().trim().min(1).max(1000) }).parse(req.body).reason;
  const batch = await prisma.purchaseInvoiceImport.findUnique({ where: { id }, select: { status: true } });
  if (!batch) throw new AppError("Invoice import not found", 404);
  if (batch.status !== "REVIEW") throw new AppError("This invoice import has already been decided", 409);
  res.json(
    await prisma.purchaseInvoiceImport.update({
      where: { id, status: "REVIEW" },
      data: {
        status: "REJECTED",
        extractionError: reason,
        reviewedById: req.user!.id,
        reviewedAt: new Date(),
      },
    }),
  );
});
