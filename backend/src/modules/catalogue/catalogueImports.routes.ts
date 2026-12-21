import { createHash, randomUUID } from "node:crypto";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { prisma } from "../../db.js";
import { Prisma } from "../../generated/prisma/client.js";
import { AppError } from "../../errors.js";
import { requirePermission } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { randomUUID as uuid } from "node:crypto";
import { processImage } from "./image.processing.js";
import { readObject, removeImage, removeObject, saveImage, saveObject } from "../../storage/imageStorage.js";
import { parseCatalogueFileDetailed } from "./catalogueImport.parser.js";
import { matchCatalogueImageFromText } from "./catalogueImageMatching.js";

export const catalogueImportsRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024, files: 1 } });
const reviewImageSelect = { id: true, sourceName: true, mimeType: true, sourcePage: true, sourceSheet: true, extractionMetadata: true, proposedProductId: true, proposedVariantId: true, confidence: true, matchEvidence: true, reviewStatus: true, rightsStatus: true, rightsNote: true, duplicateOfImageId: true, reviewedAt: true, rejectedReason: true } as const;
const aliases: Record<string, string[]> = {
  brand: ["brand", "manufacturer", "company", "company name"], name: ["name", "product", "product name", "model name"],
  modelCode: ["model", "model code", "model number", "code"], category: ["category", "product type", "type"],
  series: ["series", "collection"], description: ["description", "details"], dimensions: ["dimension", "dimensions"], specifications: ["specification", "specifications", "specs"], colour: ["colour", "color"],
  colourCode: ["colour code", "color code", "manufacturer colour code"], size: ["size", "configuration"], sku: ["sku", "variant code", "item code"],
};
function extract(values: Record<string, string>) {
  const normal = new Map(Object.entries(values).map(([key, value]) => [key.trim().toLowerCase(), value.trim()]));
  const result: Record<string, string> = {};
  for (const [field, names] of Object.entries(aliases)) {
    const key = names.find((name) => normal.has(name));
    if (key && normal.get(key)) result[field] = normal.get(key)!;
  }
  return result;
}

catalogueImportsRouter.post("/", requirePermission("catalogue.manage"), upload.single("file"), async (req, res) => {
  if (!req.file) throw new AppError("Choose a catalogue file");
  const file = req.file;
  const digest = createHash("sha256").update(file.buffer).digest("hex");
  const previous = await prisma.catalogueImport.findFirst({ where: { sourceHash: digest, status: { in: ["REVIEW", "PARTIALLY_IMPORTED", "COMPLETED"] } }, orderBy: { uploadedAt: "desc" }, include: { _count: { select: { rows: true, images: true } } } });
  if (previous && previous._count.rows > 0) throw new AppError(`This exact file was already imported for review (import ${previous.id})`, 409);
  if (previous && await prisma.catalogueImportImage.count({ where: { importId: previous.id, reviewStatus: { not: "PENDING" } } }) > 0) {
    throw new AppError(`This exact file already has reviewed images in import ${previous.id}`, 409);
  }
  const parsed = await parseCatalogueFileDetailed(file.originalname, file.buffer);
  const grouped = new Map<string, { rowNumber: number; sourceRows: Record<string, string>[]; product: Record<string, string>; variants: Record<string, string>[] }>();
  for (const source of parsed.rows) {
    const extractedData = extract(source.values);
    const identity = [extractedData.brand?.toLowerCase() ?? "", extractedData.modelCode?.toLowerCase() ?? extractedData.name?.toLowerCase() ?? `row-${source.rowNumber}`, extractedData.category?.toLowerCase() ?? ""].join("|");
    const group = grouped.get(identity) ?? { rowNumber: source.rowNumber, sourceRows: [], product: extractedData, variants: [] };
    group.sourceRows.push(source.values);
    if (extractedData.sku || extractedData.colour || extractedData.colourCode || extractedData.size) {
      group.variants.push(Object.fromEntries(Object.entries(extractedData).filter(([key]) => ["sku", "colour", "colourCode", "size"].includes(key))));
    }
    grouped.set(identity, group);
  }
  const rows = [...grouped.values()].map((group) => ({
    rowNumber: group.rowNumber,
    sourceRows: group.sourceRows,
    extractedData: { ...group.product, variants: group.variants },
  }));
  const key = previous?.sourceFileKey ?? `${randomUUID()}-${file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100)}`;
  if (!previous) await saveObject(key, file.buffer, file.mimetype || "application/octet-stream");
  try {
    const [brands, categories, existingProducts] = await Promise.all([
      prisma.brand.findMany({ select: { id: true, name: true } }),
      prisma.category.findMany({ select: { id: true, name: true } }),
      prisma.product.findMany({ select: { id: true, name: true, modelCode: true, brandId: true, categoryId: true } }),
    ]);
    const byName = (list: { id: number; name: string }[], name?: string) => name ? list.find((item) => item.name.trim().toLowerCase() === name.trim().toLowerCase()) : undefined;
    const batchData = {
      sourceName: file.originalname, sourceType: file.mimetype || "application/octet-stream", sourceHash: digest,
      sourceFileKey: key, uploadedById: req.user!.id, status: "REVIEW" as const, uploadError: null,
      rows: { create: rows.map((row) => {
        const extractedData = row.extractedData as Record<string, unknown>;
        const stringField = (field: string) => typeof extractedData[field] === "string" ? extractedData[field] as string : undefined;
        const brand = byName(brands, stringField("brand"));
        const category = byName(categories, stringField("category"));
        const modelCode = stringField("modelCode"), productName = stringField("name");
        const existing = brand ? existingProducts.find((product) => product.brandId === brand.id && (
          Boolean(modelCode && product.modelCode?.trim().toLowerCase() === modelCode.trim().toLowerCase()) ||
          Boolean(category && productName && product.categoryId === category.id && product.name.trim().toLowerCase() === productName.trim().toLowerCase())
        )) : undefined;
        return { rowKey: String(row.rowNumber), sourceRows: row.sourceRows as unknown as Prisma.InputJsonArray, extractedData: extractedData as Prisma.InputJsonObject, matchInfo: {
          brandId: brand?.id ?? null, categoryId: category?.id ?? null,
          productId: existing?.id ?? null, existingName: existing?.name ?? null,
          confidence: existing && modelCode && existing.modelCode?.trim().toLowerCase() === modelCode.trim().toLowerCase() ? "HIGH" : existing ? "MEDIUM" : "LOW",
          warnings: [!brand && "Brand needs to be created or mapped", !category && "Category needs to be created or mapped", !productName && "Product name missing"].filter(Boolean),
        } };
      }) },
    };
    const batch = previous
      ? await prisma.catalogueImport.update({ where: { id: previous.id }, data: batchData, include: { rows: true } })
      : await prisma.catalogueImport.create({ data: batchData, include: { rows: true } });
    const candidates = await prisma.product.findMany({ include: { brand: true, category: true, variants: true }, take: 5000 });
    for (const extracted of previous?._count.images ? [] : parsed.images) {
      const imageKey = `${randomUUID()}.${extracted.sourceName.split(".").at(-1)?.toLowerCase().replace(/[^a-z0-9]/g, "") || "bin"}`;
      const thumbKey = `${randomUUID()}.webp`;
      const processed = await processImage(extracted.buffer, extracted.sourceName);
      const contentHash = createHash("sha256").update(extracted.buffer).digest("hex");
      const duplicate = await prisma.catalogueImportImage.findFirst({ where: { contentHash }, select: { id: true } });
      await saveObject(imageKey, extracted.buffer, extracted.mimeType);
      await saveObject(thumbKey, processed.thumb, "image/webp");
      const match = extracted.metadata.renderedPageCapture
        ? { productId: null, variantId: null, confidence: "LOW" as const, evidence: ["Full-page capture retained for review; it is not treated as an individual product image"] }
        : matchCatalogueImageFromText(extracted.nearbyText ?? "", candidates.flatMap((p) => p.variants.length ? p.variants.map((v) => ({ productId: p.id, productName: p.name, manufacturer: p.brand.name, category: p.category.name, modelCode: p.modelCode, variantId: v.id, sku: v.sku, colourCode: v.colourCode })) : [{ productId: p.id, productName: p.name, manufacturer: p.brand.name, category: p.category.name, modelCode: p.modelCode }]));
      await prisma.catalogueImportImage.create({ data: {
        importId: batch.id, sourceFileKey: imageKey, thumbnailFileKey: thumbKey, sourceName: extracted.sourceName,
        sourceDocumentKey: key, mimeType: extracted.mimeType, sourcePage: extracted.page ?? null, sourceSheet: extracted.sheet ?? null,
        extractionMetadata: { ...extracted.metadata, ...(extracted.cell ? { cell: extracted.cell } : {}) },
        contentHash, duplicateOfImageId: duplicate?.id ?? null,
        proposedProductId: match.productId, proposedVariantId: match.variantId,
        confidence: match.confidence, matchEvidence: match.evidence,
      } });
    }
    res.status(201).json(batch);
  } catch (error) {
    if (!previous) { const { removeObject } = await import("../../storage/imageStorage.js"); await removeObject(key); }
    throw error;
  }
});

catalogueImportsRouter.get("/", requirePermission("catalogue.manage"), async (_req, res) => {
  res.json(await prisma.catalogueImport.findMany({ orderBy: { uploadedAt: "desc" }, select: { id: true, sourceName: true, sourceType: true, status: true, uploadError: true, uploadedById: true, uploadedAt: true, completedAt: true, _count: { select: { rows: true, images: true } } } }));
});
catalogueImportsRouter.get("/:id", requirePermission("catalogue.manage"), async (req, res) => {
  const id = Number(req.params.id); if (!Number.isInteger(id) || id <= 0) throw new AppError("Invalid import id");
  const batch = await prisma.catalogueImport.findUnique({ where: { id }, select: { id: true, sourceName: true, sourceType: true, sourceHash: true, status: true, uploadError: true, uploadedById: true, uploadedAt: true, completedAt: true, rows: { orderBy: { id: "asc" } }, images: { orderBy: { id: "asc" }, select: reviewImageSelect } } });
  if (!batch) throw new AppError("Import not found", 404); res.json(batch);
});
catalogueImportsRouter.get("/:id/source", requirePermission("catalogue.manage"), async (req, res) => {
  const id = Number(req.params.id); if (!Number.isInteger(id) || id <= 0) throw new AppError("Invalid import id");
  const batch = await prisma.catalogueImport.findUnique({ where: { id }, select: { sourceName: true, sourceType: true, sourceFileKey: true } });
  if (!batch?.sourceFileKey) throw new AppError("Source document not found", 404);
  const body = await readObject(batch.sourceFileKey);
  res.set({ "Content-Type": batch.sourceType, "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(batch.sourceName)}`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }).send(body);
});
catalogueImportsRouter.get("/:id/images/:imageId/preview", requirePermission("catalogue.manage"), async (req, res) => {
  const importId = Number(req.params.id), imageId = Number(req.params.imageId);
  const image = await prisma.catalogueImportImage.findFirst({ where: { id: imageId, importId }, select: { thumbnailFileKey: true } });
  if (!image) throw new AppError("Import image not found", 404);
  const body = await readObject(image.thumbnailFileKey);
  res.set({ "Content-Type": "image/webp", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }).send(body);
});
catalogueImportsRouter.post("/:id/images/:imageId/replacement", requirePermission("catalogue.manage"), upload.single("file"), async (req, res) => {
  const importId = Number(req.params.id), imageId = Number(req.params.imageId);
  const current = await prisma.catalogueImportImage.findFirst({ where: { id: imageId, importId } });
  if (!current) throw new AppError("Import image not found", 404);
  if (current.reviewStatus !== "PENDING") throw new AppError("Only pending import images can be replaced", 409);
  if (!req.file) throw new AppError("Choose a replacement image");
  const processed = await processImage(req.file.buffer, req.file.originalname);
  const sourceKey = `${randomUUID()}-replacement`;
  const thumbnailKey = `${randomUUID()}-replacement-thumb.webp`;
  const replacementHash = createHash("sha256").update(req.file.buffer).digest("hex");
  const duplicate = await prisma.catalogueImportImage.findFirst({ where: { contentHash: replacementHash, id: { not: current.id } }, select: { id: true } });
  await saveObject(sourceKey, req.file.buffer, req.file.mimetype || "application/octet-stream");
  await saveObject(thumbnailKey, processed.thumb, "image/webp");
  const updated = await prisma.catalogueImportImage.update({ where: { id: current.id }, data: {
    replacementFileKey: sourceKey, thumbnailFileKey: thumbnailKey,
    contentHash: replacementHash, duplicateOfImageId: duplicate?.id ?? null,
    extractionMetadata: { ...(current.extractionMetadata as Record<string, unknown>), originalContentHash: current.contentHash, replacedBy: req.user!.id, replacementName: req.file.originalname },
  } });
  await Promise.all([removeObject(current.thumbnailFileKey), ...(current.replacementFileKey ? [removeObject(current.replacementFileKey)] : [])]);
  res.json(updated);
});

const reviewSchema = z.object({ decision: z.enum(["CREATE", "UPDATE", "REJECT"]), reviewedData: z.record(z.string(), z.unknown()).optional(), allowPossibleDuplicate: z.boolean().optional(), decisionNote: z.string().trim().max(1000).optional() });
catalogueImportsRouter.patch("/:importId/rows/:rowId", requirePermission("catalogue.manage"), validateBody(reviewSchema), async (req, res) => {
  const importId = Number(req.params.importId), rowId = Number(req.params.rowId);
  const row = await prisma.catalogueImportRow.findFirst({ where: { id: rowId, importId } }); if (!row) throw new AppError("Import row not found", 404);
  if (row.status === "IMPORTED") throw new AppError("Imported rows cannot be edited", 409);
  const result = await prisma.catalogueImportRow.update({ where: { id: rowId }, data: { ...req.body, reviewedById: req.user!.id, reviewedAt: new Date(), status: req.body.decision === "REJECT" ? "REJECTED" : "APPROVED" } });
  res.json(result);
});

catalogueImportsRouter.post("/:id/finalize", requirePermission("catalogue.manage"), async (req, res) => {
  const id = Number(req.params.id); if (!Number.isInteger(id) || id <= 0) throw new AppError("Invalid import id");
  const rows = await prisma.catalogueImportRow.findMany({ where: { importId: id, status: "APPROVED", decision: { in: ["CREATE", "UPDATE"] } }, orderBy: { id: "asc" } });
  let imported = 0;
  for (const row of rows) {
    try {
      const data = (row.reviewedData ?? row.extractedData) as Record<string, unknown>;
      const match = row.matchInfo as { brandId?: number | null; categoryId?: number | null; productId?: number | null; confidence?: string };
      const brandId = Number(data.brandId ?? match.brandId), categoryId = Number(data.categoryId ?? match.categoryId);
      if (!data.name || !Number.isInteger(brandId) || brandId <= 0 || !Number.isInteger(categoryId) || categoryId <= 0) throw new AppError("Map a valid brand, category and product name before finalising");
      if (match.productId && row.decision === "CREATE" && !row.allowPossibleDuplicate) throw new AppError("Creating a second copy requires explicit duplicate confirmation; update the matched product instead");
      const product = await prisma.$transaction(async (tx) => {
        let saved;
        if (row.decision === "UPDATE" && match.productId) {
          saved = await tx.product.update({ where: { id: match.productId }, data: {
            ...(typeof data.name === "string" && { name: data.name }),
            ...(typeof data.description === "string" && { description: data.description }),
            ...(typeof data.modelCode === "string" && { modelCode: data.modelCode }),
            ...(typeof data.series === "string" && { series: data.series }),
            ...(typeof data.brandId === "number" && { brandId }), ...(typeof data.categoryId === "number" && { categoryId }),
            ...(typeof data.dimensions === "string" && { dimensions: { sourceText: data.dimensions } }),
            ...(typeof data.specifications === "string" && { specifications: { sourceText: data.specifications } }),
          } });
        } else {
          saved = await tx.product.create({ data: { name: String(data.name), brandId, categoryId, isPublished: false,
            ...(typeof data.description === "string" && { description: data.description }), ...(typeof data.modelCode === "string" && { modelCode: data.modelCode }), ...(typeof data.series === "string" && { series: data.series }),
            ...(typeof data.dimensions === "string" && { dimensions: { sourceText: data.dimensions } }), ...(typeof data.specifications === "string" && { specifications: { sourceText: data.specifications } }),
          } });
        }
        const variants: Record<string, unknown>[] = Array.isArray(data.variants)
          ? data.variants.filter((value): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value))
          : [data];
        for (const [index, variantData] of variants.entries()) {
          if (!variantData.sku && !variantData.colour && !variantData.colourCode && !variantData.size) continue;
          const variantSku = typeof variantData.sku === "string" && variantData.sku.trim() ? variantData.sku.trim() : `CAT-${saved.id}-${row.id}-${index + 1}`;
          const variantExists = await tx.productVariant.findUnique({ where: { sku: variantSku }, select: { id: true, productId: true } });
          if (variantExists && variantExists.productId !== saved.id) throw new AppError(`SKU ${variantSku} already belongs to another product`);
          const variant = variantExists ? await tx.productVariant.update({ where: { id: variantExists.id }, data: {
            ...(typeof variantData.colour === "string" && { colour: variantData.colour }), ...(typeof variantData.colourCode === "string" && { colourCode: variantData.colourCode }), ...(typeof variantData.size === "string" && { size: variantData.size }),
          } }) : await tx.productVariant.create({ data: { productId: saved.id, sku: variantSku, ...(typeof variantData.colour === "string" && { colour: variantData.colour }), ...(typeof variantData.colourCode === "string" && { colourCode: variantData.colourCode }), ...(typeof variantData.size === "string" && { size: variantData.size }), manufacturerAvailability: "UNCONFIRMED" } });
          const godowns = await tx.godown.findMany({ where: { isActive: true }, select: { id: true } });
          if (godowns.length) await tx.stockLevel.createMany({ data: godowns.map((g) => ({ variantId: variant.id, godownId: g.id, quantity: 0 })), skipDuplicates: true });
        }
        await tx.catalogueImportRow.update({ where: { id: row.id }, data: { status: "IMPORTED", resultProductId: saved.id, importedAt: new Date(), error: null } });
        return saved;
      });
      if (product) imported++;
    } catch (error) {
      await prisma.catalogueImportRow.update({ where: { id: row.id }, data: { status: "ERROR", error: error instanceof Error ? error.message : "Import failed" } });
    }
  }
  const remaining = await prisma.catalogueImportRow.count({ where: { importId: id, status: { in: ["APPROVED", "PENDING", "ERROR"] } } });
  const batch = await prisma.catalogueImport.update({ where: { id }, data: { status: remaining ? "PARTIALLY_IMPORTED" : "COMPLETED", ...(remaining === 0 && { completedAt: new Date() }) } });
  res.json({ imported, remaining, status: batch.status });
});

const imageReviewSchema = z.object({
  decision: z.enum(["APPROVE", "REJECT"]).optional(),
  productId: z.number().int().positive().nullable().optional(),
  variantId: z.number().int().positive().nullable().optional(),
  role: z.enum(["PRIMARY", "SECONDARY", "DETAIL", "LIFESTYLE", "COLOUR_SAMPLE"]).optional(),
  rightsStatus: z.enum(["UNREVIEWED", "VERIFIED", "REJECTED"]).optional(),
  rightsNote: z.string().trim().max(1000).nullable().optional(),
  rejectedReason: z.string().trim().max(1000).nullable().optional(),
});
catalogueImportsRouter.patch("/:importId/images/:imageId", requirePermission("catalogue.manage"), validateBody(imageReviewSchema), async (req, res) => {
  const importId = Number(req.params.importId), imageId = Number(req.params.imageId);
  const image = await prisma.catalogueImportImage.findFirst({ where: { id: imageId, importId } });
  if (!image) throw new AppError("Import image not found", 404);
  if (image.reviewStatus !== "PENDING") throw new AppError("This image has already been reviewed", 409);
  const { decision, productId, variantId, role, rightsStatus, rightsNote, rejectedReason } = req.body;
  const targetProductId = productId === undefined ? image.proposedProductId : productId;
  const targetVariantId = variantId === undefined ? image.proposedVariantId : variantId;
  if (decision === "APPROVE") {
    if (!targetProductId) throw new AppError("Assign this image to a product before approving it");
    if (image.confidence === "LOW" && (productId === undefined || productId === null)) throw new AppError("Low confidence images require manual product reassignment");
    if ((rightsStatus ?? image.rightsStatus) !== "VERIFIED") throw new AppError("Verify image usage rights before approval");
    const product = await prisma.product.findUnique({ where: { id: targetProductId }, select: { id: true } });
    if (!product) throw new AppError("Product not found", 404);
    if (targetVariantId) {
      const variant = await prisma.productVariant.findFirst({ where: { id: targetVariantId, productId: targetProductId }, select: { id: true } });
      if (!variant) throw new AppError("Variant does not belong to the selected product");
    }
    if (role === "COLOUR_SAMPLE" && !targetVariantId) throw new AppError("A colour sample must be assigned to a variant");
    if (role === "PRIMARY" && targetVariantId) throw new AppError("The primary image must be a product-level image");
    const original = await readObject(image.replacementFileKey ?? image.sourceFileKey);
    const key = uuid();
    const processed = await processImage(original, image.sourceName);
    await saveImage(key, processed);
    try {
      const saved = await prisma.$transaction(async (tx) => {
        const current = await tx.catalogueImportImage.findFirst({ where: { id: imageId, importId } });
        if (!current || current.reviewStatus !== "PENDING") throw new AppError("Image review changed while approving", 409);
        if (role === "PRIMARY") await tx.productImage.updateMany({ where: { productId: targetProductId!, isPrimary: true }, data: { isPrimary: false } });
        const link = await tx.productImage.create({ data: {
          productId: targetProductId!, variantId: targetVariantId ?? null,
          kind: role === "COLOUR_SAMPLE" ? "COLOUR_SAMPLE" : "PHOTO", role: role ?? "SECONDARY", isPrimary: role === "PRIMARY", fileKey: key,
          sourceNote: `Manufacturer catalogue import ${importId}: ${image.sourceName}`,
          rightsStatus: "VERIFIED", rightsNote: rightsNote ?? null, rightsReviewedAt: new Date(),
          sourceImportImageId: image.id, uploadedById: req.user!.id,
        } });
        await tx.catalogueImportImage.update({ where: { id: image.id }, data: {
          proposedProductId: targetProductId, proposedVariantId: targetVariantId ?? null,
          reviewStatus: "APPROVED", rightsStatus: "VERIFIED", rightsNote: rightsNote ?? image.rightsNote,
          reviewedById: req.user!.id, reviewedAt: new Date(),
        } });
        return link;
      });
      res.status(201).json(saved);
    } catch (error) { await removeImage(key); throw error; }
    return;
  }
  const updated = await prisma.catalogueImportImage.update({ where: { id: image.id }, data: {
    ...(productId !== undefined && { proposedProductId: productId }), ...(variantId !== undefined && { proposedVariantId: variantId }),
    ...(rightsStatus !== undefined && { rightsStatus }), ...(rightsNote !== undefined && { rightsNote }),
    ...(decision === "REJECT" && { reviewStatus: "REJECTED", rejectedReason: rejectedReason ?? "Rejected during admin review" }),
    reviewedById: req.user!.id, reviewedAt: new Date(),
  } });
  res.json(updated);
});
