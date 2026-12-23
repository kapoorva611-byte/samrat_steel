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

import { pdfReviewRouter } from "./pdfReview.routes.js";
import { sameModel, type Progress } from "./pdfDraft.js";
export const catalogueImportsRouter = Router();
catalogueImportsRouter.use("/pdf", pdfReviewRouter);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024, files: 1 } });
const reviewImageSelect = {
  id: true,
  sourceName: true,
  mimeType: true,
  sourcePage: true,
  sourceSheet: true,
  extractionMetadata: true,
  proposedProductId: true,
  proposedVariantId: true,
  confidence: true,
  matchEvidence: true,
  reviewStatus: true,
  rightsStatus: true,
  rightsNote: true,
  duplicateOfImageId: true,
  reviewedAt: true,
  rejectedReason: true,
} as const;
import { download, assertSheet, normal } from "../spreadsheets.js";
import { catalogueIndex, planCatalogue, type Proposal } from "./catalogueSheet.js";

catalogueImportsRouter.get("/template", requirePermission("catalogue.manage"), (_req, res) =>
  download(res, "catalogue"),
);

catalogueImportsRouter.post(
  "/",
  requirePermission("catalogue.manage"),
  upload.single("file"),
  async (req, res) => {
    assertSheet(req.file);
    const file = req.file;
    const digest = createHash("sha256").update(file.buffer).digest("hex");
    const previous = await prisma.catalogueImport.findFirst({
      where: { sourceHash: digest, status: { in: ["REVIEW", "PARTIALLY_IMPORTED", "COMPLETED"] } },
      orderBy: { uploadedAt: "desc" },
      include: { _count: { select: { rows: true, images: true } } },
    });
    if (
      previous &&
      previous._count.rows > 0 &&
      (previous.status !== "REVIEW" ||
        (await prisma.catalogueImportRow.count({
          where: { importId: previous.id, status: { in: ["IMPORTED", "APPROVED", "REJECTED"] } },
        })))
    )
      throw new AppError(`This exact file was already imported for review (import ${previous.id})`, 409);
    if (
      previous &&
      (await prisma.catalogueImportImage.count({
        where: { importId: previous.id, reviewStatus: { not: "PENDING" } },
      })) > 0
    ) {
      throw new AppError(`This exact file already has reviewed images in import ${previous.id}`, 409);
    }
    const parsed = await parseCatalogueFileDetailed(file.originalname, file.buffer);
    const rows = await planCatalogue(prisma, parsed.rows);
    if (previous?._count.rows) {
      // Revalidate an undecided preview if the catalogue changed or an older parser created it.
      const prior = await prisma.catalogueImportRow.findMany({
        where: { importId: previous.id },
        orderBy: { id: "asc" },
      });
      if (
        prior.length === rows.length &&
        rows.every((row, i) => {
          const info = prior[i]!.matchInfo as {
            rowNumbers?: number[];
            productId?: number;
            newVariants?: number;
          } | null;
          return (
            info?.rowNumbers &&
            info.productId === row.matchInfo.productId &&
            info.newVariants === row.matchInfo.newVariants &&
            prior[i]!.error === row.error
          );
        })
      )
        throw new AppError("This file is already awaiting review in import #" + previous.id, 409);
    }
    const key = `${parsed.images.length ? "" : "local-sheet-"}${randomUUID()}-${file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100)}`;
    const saved: string[] = [];
    const images: Prisma.CatalogueImportImageCreateManyImportBatchInput[] = [];
    try {
      await saveObject(key, file.buffer, file.mimetype || "application/octet-stream");
      saved.push(key);
      for (const extracted of parsed.images) {
        const imageKey = `${randomUUID()}.${
          extracted.sourceName
            .split(".")
            .at(-1)
            ?.toLowerCase()
            .replace(/[^a-z0-9]/g, "") || "bin"
        }`;
        const thumbKey = `${randomUUID()}.webp`;
        const processed = await processImage(extracted.buffer, extracted.sourceName);
        const contentHash = createHash("sha256").update(extracted.buffer).digest("hex");
        const duplicate = await prisma.catalogueImportImage.findFirst({
          where: { contentHash },
          select: { id: true },
        });
        await saveObject(imageKey, extracted.buffer, extracted.mimeType);
        saved.push(imageKey);
        await saveObject(thumbKey, processed.thumb, "image/webp");
        saved.push(thumbKey);
        images.push({
          sourceFileKey: imageKey,
          thumbnailFileKey: thumbKey,
          sourceName: extracted.sourceName,
          sourceDocumentKey: key,
          mimeType: extracted.mimeType,
          sourcePage: extracted.page ?? null,
          sourceSheet: extracted.sheet ?? null,
          extractionMetadata: { ...extracted.metadata, ...(extracted.cell ? { cell: extracted.cell } : {}) },
          contentHash,
          duplicateOfImageId: duplicate?.id ?? null,
          confidence: "LOW",
          matchEvidence: ["Confirm the spreadsheet row after importing the products."],
        });
      }
      // A failed image must not leave a half-created batch that blocks a corrected upload.
      const batch = await prisma.catalogueImport.create({
        data: {
          sourceName: file.originalname,
          sourceType: file.originalname.toLowerCase().endsWith(".csv")
            ? "text/csv"
            : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          sourceHash: digest,
          sourceFileKey: key,
          uploadedById: req.user!.id,
          rows: { createMany: { data: rows } },
          ...(images.length > 0 && { images: { createMany: { data: images } } }),
        },
        include: { rows: true },
      });
      res.status(201).json(batch);
    } catch (error) {
      await Promise.allSettled(saved.map(removeObject));
      throw error;
    }
  },
);

catalogueImportsRouter.get("/", requirePermission("catalogue.manage"), async (_req, res) => {
  res.json(
    await prisma.catalogueImport.findMany({
      orderBy: { uploadedAt: "desc" },
      select: {
        id: true,
        sourceName: true,
        sourceType: true,
        status: true,
        uploadError: true,
        uploadedById: true,
        uploadedAt: true,
        completedAt: true,
        _count: { select: { rows: true, images: true } },
      },
    }),
  );
});
catalogueImportsRouter.get("/:id", requirePermission("catalogue.manage"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new AppError("Invalid import id");
  if (req.query.compact === "true") {
    const job = await prisma.catalogueImport.findUnique({
      where: { id },
      select: { id: true, pdfProgress: true, sourceName: true, status: true, uploadError: true },
    });
    if (job?.pdfProgress && (job.pdfProgress as unknown as Progress).state !== "READY") {
      res.json({ ...job, rows: [], images: [] });
      return;
    }
  }
  const batch = await prisma.catalogueImport.findUnique({
    where: { id },
    select: {
      id: true,
      sourceName: true,
      sourceType: true,
      pdfProgress: true,
      sourceHash: true,
      status: true,
      uploadError: true,
      uploadedById: true,
      uploadedAt: true,
      completedAt: true,
      rows: { orderBy: { id: "asc" } },
      images: { orderBy: { id: "asc" }, select: reviewImageSelect },
    },
  });
  if (!batch) throw new AppError("Import not found", 404);
  res.json(batch);
});
catalogueImportsRouter.get("/:id/source", requirePermission("catalogue.manage"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new AppError("Invalid import id");
  const batch = await prisma.catalogueImport.findUnique({
    where: { id },
    select: { sourceName: true, sourceType: true, sourceFileKey: true },
  });
  if (!batch?.sourceFileKey) throw new AppError("Source document not found", 404);
  const body = await readObject(batch.sourceFileKey);
  res
    .set({
      "Content-Type": batch.sourceType,
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(batch.sourceName)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    })
    .send(body);
});
catalogueImportsRouter.get(
  "/:id/images/:imageId/preview",
  requirePermission("catalogue.manage"),
  async (req, res) => {
    const importId = Number(req.params.id),
      imageId = Number(req.params.imageId);
    const image = await prisma.catalogueImportImage.findFirst({
      where: { id: imageId, importId },
      select: { thumbnailFileKey: true },
    });
    if (!image) throw new AppError("Import image not found", 404);
    const body = await readObject(image.thumbnailFileKey);
    res
      .set({
        "Content-Type": "image/webp",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      })
      .send(body);
  },
);
catalogueImportsRouter.post(
  "/:id/images/:imageId/replacement",
  requirePermission("catalogue.manage"),
  upload.single("file"),
  async (req, res) => {
    const importId = Number(req.params.id),
      imageId = Number(req.params.imageId);
    const current = await prisma.catalogueImportImage.findFirst({ where: { id: imageId, importId } });
    if (!current) throw new AppError("Import image not found", 404);
    if (current.reviewStatus !== "PENDING")
      throw new AppError("Only pending import images can be replaced", 409);
    if (!req.file) throw new AppError("Choose a replacement image");
    const processed = await processImage(req.file.buffer, req.file.originalname);
    const sourceKey = `${randomUUID()}-replacement`;
    const thumbnailKey = `${randomUUID()}-replacement-thumb.webp`;
    const replacementHash = createHash("sha256").update(req.file.buffer).digest("hex");
    const duplicate = await prisma.catalogueImportImage.findFirst({
      where: { contentHash: replacementHash, id: { not: current.id } },
      select: { id: true },
    });
    await saveObject(sourceKey, req.file.buffer, req.file.mimetype || "application/octet-stream");
    await saveObject(thumbnailKey, processed.thumb, "image/webp");
    const updated = await prisma.catalogueImportImage.update({
      where: { id: current.id, reviewStatus: "PENDING", contentHash: current.contentHash },
      data: {
        replacementFileKey: sourceKey,
        thumbnailFileKey: thumbnailKey,
        contentHash: replacementHash,
        duplicateOfImageId: duplicate?.id ?? null,
        extractionMetadata: {
          ...(current.extractionMetadata as Record<string, unknown>),
          originalContentHash: current.contentHash,
          replacedBy: req.user!.id,
          replacementName: req.file.originalname,
        },
      },
    });
    await Promise.all([
      removeObject(current.thumbnailFileKey),
      ...(current.replacementFileKey ? [removeObject(current.replacementFileKey)] : []),
    ]);
    res.json(updated);
  },
);

const reviewSchema = z.object({
  decision: z.enum(["CREATE", "UPDATE", "REJECT"]),
  reviewedData: z.record(z.string(), z.unknown()).optional(),
  allowPossibleDuplicate: z.boolean().optional(),
  decisionNote: z.string().trim().max(1000).optional(),
});
catalogueImportsRouter.patch(
  "/:importId/rows/:rowId",
  requirePermission("catalogue.manage"),
  validateBody(reviewSchema),
  async (req, res) => {
    const importId = Number(req.params.importId),
      rowId = Number(req.params.rowId);
    const row = await prisma.catalogueImportRow.findFirst({ where: { id: rowId, importId } });
    if (!row) throw new AppError("Import row not found", 404);
    if (row.rowKey.startsWith("pdf-") && req.body.decision !== "REJECT")
      throw new AppError("Check PDF proposals on the PDF review screen");
    if (row.rowKey.startsWith("ai-") || (row.error && req.body.decision !== "REJECT"))
      throw new AppError("Correct the file and upload it again");
    if (req.body.reviewedData && JSON.stringify(req.body.reviewedData) !== JSON.stringify(row.extractedData))
      throw new AppError("Correct the spreadsheet and upload again");
    if (row.status === "IMPORTED") throw new AppError("Imported rows cannot be edited", 409);
    const result = await prisma.catalogueImportRow.update({
      where: { id: rowId, status: { not: "IMPORTED" } },
      data: {
        ...req.body,
        reviewedById: req.user!.id,
        reviewedAt: new Date(),
        status: req.body.decision === "REJECT" ? "REJECTED" : "APPROVED",
      },
    });
    res.json(result);
  },
);

catalogueImportsRouter.post("/:id/finalize", requirePermission("catalogue.manage"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new AppError("Invalid import id");
  const result = await prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM catalogue_imports WHERE id = ${id} FOR UPDATE`;
      const batch = await tx.catalogueImport.findUnique({ where: { id } });
      if (!batch) throw new AppError("Import not found", 404);
      const pdf = batch.pdfProgress as unknown as Progress | null;
      if (pdf && pdf.state !== "READY") throw new AppError("Wait for the PDF to finish", 409);
      if (!pdf && !/\.(csv|xlsx)$/i.test(batch.sourceName))
        throw new AppError("Use a spreadsheet to import products");
      const bulk = !pdf && req.body?.approveAll === true;
      if (pdf && req.body?.approveAll !== true) throw new AppError("Confirm the verified models");
      const rows = await tx.catalogueImportRow.findMany({
        where: {
          importId: id,
          status: { in: bulk ? ["PENDING", "APPROVED"] : ["APPROVED"] },
          error: null,
          NOT: { rowKey: { startsWith: "ai-" } },
        },
        orderBy: { id: "asc" },
      });
      if (!rows.length) return { imported: 0, status: batch.status };
      // Recheck model identities under a write lock, including concurrent manual changes.
      await tx.$executeRaw`LOCK TABLE brands, categories, products, product_variants IN SHARE ROW EXCLUSIVE MODE`;
      const match = await catalogueIndex(tx);
      const plans = rows.map((row) => {
        const data = ((pdf && row.reviewedData) || row.extractedData) as unknown as Proposal;
        if (!data.brand || !data.category || !Array.isArray(data.specifications))
          throw new AppError("This preview predates spreadsheet validation. Upload a corrected sheet.");
        const info = match(data);
        const prior = row.matchInfo as {
          productId: number | null;
          newVariants: number;
          currentVersion?: string;
          overwrite?: string[];
        };
        if (pdf && prior.overwrite?.length && prior.currentVersion !== info.product?.updatedAt.toISOString())
          throw new AppError("Details changed since preview. Check " + data.name + " again.", 409);
        if (info.productId !== prior.productId || info.additions.length !== prior.newVariants)
          throw new AppError(
            pdf
              ? "Catalogue changed. Review " + data.name + " again."
              : "Catalogue changed since preview. Upload the file again to refresh row " + row.rowKey,
            409,
          );
        return { row, data, info, overwrite: pdf ? (prior.overwrite ?? []) : [] };
      });
      if (
        pdf &&
        plans.some((p, i) =>
          plans
            .slice(0, i)
            .some(
              (other) =>
                sameModel(p.data, other.data) ||
                (p.info.productId && other.info.productId === p.info.productId),
            ),
        )
      )
        throw new AppError("Repeated model. Skip or correct the duplicate before approval.", 409);
      const brands = new Map(plans.map((p) => [normal(p.data.brand), p.data.brand]));
      const categories = new Map(plans.map((p) => [normal(p.data.category), p.data.category]));
      for (const plan of plans) {
        if (plan.info.brandId) brands.delete(normal(plan.data.brand));
        if (plan.info.categoryId) categories.delete(normal(plan.data.category));
      }
      const createdBrands = await tx.brand.createManyAndReturn({
        data: [...brands.values()].map((name) => ({ name })),
      });
      const createdCategories = await tx.category.createManyAndReturn({
        data: [...categories.values()].map((name) => ({ name })),
      });

      const links: { id: number; product: number }[] = [];
      const variants: Prisma.ProductVariantCreateManyInput[] = [];
      for (const { row, data, info, overwrite } of plans) {
        const brandId = info.brandId ?? createdBrands.find((b) => normal(b.name) === normal(data.brand))!.id;
        const categoryId =
          info.categoryId ?? createdCategories.find((b) => normal(b.name) === normal(data.category))!.id;
        const productId =
          info.productId ??
          (
            await tx.product.create({
              data: {
                name: data.name,
                brandId,
                categoryId,
                specifications: data.specifications,
                modelCode: data.modelCode ?? null,
                series: data.series ?? null,
                description: data.description ?? null,
              },
              select: { id: true },
            })
          ).id;
        if (info.productId && overwrite.length)
          await tx.product.update({
            where: { id: productId },
            data: {
              ...(overwrite.includes("description") && data.description && { description: data.description }),
              ...(overwrite.includes("modelCode") && data.modelCode && { modelCode: data.modelCode }),
              ...(overwrite.includes("series") && data.series && { series: data.series }),
              ...(overwrite.includes("specifications") &&
                data.specifications.length > 0 && { specifications: data.specifications }),
            },
          });
        links.push({ id: row.id, product: productId });
        info.additions.forEach((v, index) =>
          variants.push({
            ...v,
            productId,
            sku: v.sku ?? "CAT-" + productId + "-" + row.id + "-" + (index + 1),
          }),
        );
      }
      const created = await tx.productVariant.createManyAndReturn({ data: variants, select: { id: true } });
      await tx.$executeRaw`UPDATE catalogue_import_rows AS r SET status='IMPORTED',
      decision=CASE WHEN r."matchInfo"->>'productId' IS NULL THEN 'CREATE'::"CatalogueImportDecision" ELSE 'UPDATE'::"CatalogueImportDecision" END,
      "reviewedById"=COALESCE(r."reviewedById",${req.user!.id}), "reviewedAt"=COALESCE(r."reviewedAt",now()), "importedAt"=now(), "resultProductId"=x.product
      FROM jsonb_to_recordset(${JSON.stringify(links)}::jsonb) AS x(id int, product int) WHERE r.id=x.id AND r.status IN ('PENDING','APPROVED')`;
      const photos = await tx.catalogueImportImage.findMany({
        where: { importId: id, reviewStatus: "PENDING", proposedProductId: null },
      });
      if (pdf && photos.length) {
        // Link only the suggested model. Photos still require a separate review and rights check.
        const byRow = new Map(plans.map((p, i) => [p.row.rowKey, links[i]!.product]));
        const options = await tx.productVariant.findMany({
          where: { productId: { in: links.map((l) => l.product) } },
        });
        const mappings = photos.flatMap((photo) => {
          const meta = photo.extractionMetadata as { rowKey: string; kind: string; code?: string };
          const product = byRow.get(meta.rowKey);
          if (!product) return [];
          const variants = meta.code
            ? options.filter((v) => v.productId === product && normal(v.colourCode) === normal(meta.code))
            : [];
          return [{ id: photo.id, product, variant: variants.length === 1 ? variants[0]!.id : null }];
        });
        await tx.$executeRaw`UPDATE catalogue_import_images i SET "proposedProductId"=x.product,"proposedVariantId"=x.variant
      FROM jsonb_to_recordset(${JSON.stringify(mappings)}::jsonb) AS x(id int,product int,variant int) WHERE i.id=x.id AND i."reviewStatus"='PENDING' AND i."proposedProductId" IS NULL`;
      } else if (photos.length) {
        const rowProducts = new Map<number, { id: number; name: string }>();
        plans.forEach(({ row, data }, i) => {
          for (const number of (row.matchInfo as { rowNumbers: number[] }).rowNumbers)
            rowProducts.set(number, {
              id: links[i]!.product,
              name: [data.name, data.modelCode].filter(Boolean).join(" "),
            });
        });
        for (const photo of photos) {
          const row = (photo.extractionMetadata as { anchor?: { row: number } }).anchor?.row;
          const product = row && rowProducts.get(row);
          if (product)
            await tx.catalogueImportImage.updateMany({
              where: { id: photo.id, reviewStatus: "PENDING", proposedProductId: null },
              data: {
                proposedProductId: product.id,
                confidence: "MEDIUM",
                matchEvidence: ["Row " + row + " · " + product.name + ". Check the photo before approving."],
              },
            });
        }
      }
      const remaining = await tx.catalogueImportRow.count({
        where: { importId: id, status: { in: ["APPROVED", "PENDING", "ERROR"] } },
      });
      const status = remaining ? "PARTIALLY_IMPORTED" : "COMPLETED";
      await tx.catalogueImport.update({
        where: { id },
        data: { status, completedAt: remaining ? null : new Date() },
      });
      return { imported: links.length, newVariants: created.length, remaining, status };
    },
    { timeout: 120000 },
  );
  res.json(result);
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
catalogueImportsRouter.patch(
  "/:importId/images/:imageId",
  requirePermission("catalogue.manage"),
  validateBody(imageReviewSchema),
  async (req, res) => {
    const importId = Number(req.params.importId),
      imageId = Number(req.params.imageId);
    const image = await prisma.catalogueImportImage.findFirst({ where: { id: imageId, importId } });
    if (!image) throw new AppError("Import image not found", 404);
    if (image.reviewStatus !== "PENDING") throw new AppError("This image has already been reviewed", 409);
    const { decision, productId, variantId, role, rightsStatus, rightsNote, rejectedReason } = req.body;
    const targetProductId = productId === undefined ? image.proposedProductId : productId;
    const targetVariantId = variantId === undefined ? image.proposedVariantId : variantId;
    if (decision === "APPROVE") {
      const meta = image.extractionMetadata as { kind?: string };
      if (meta.kind === "library") throw new AppError("Use the manufacturer colour library");
      if (meta.kind === "sample" && role !== "COLOUR_SAMPLE")
        throw new AppError("A swatch cannot be used as a product photo");
      if (!targetProductId) throw new AppError("Assign this image to a product before approving it");
      if (image.confidence === "LOW" && (productId === undefined || productId === null))
        throw new AppError("Low confidence images require manual product reassignment");
      if ((rightsStatus ?? image.rightsStatus) !== "VERIFIED")
        throw new AppError("Verify image usage rights before approval");
      const product = await prisma.product.findUnique({
        where: { id: targetProductId },
        select: { id: true },
      });
      if (!product) throw new AppError("Product not found", 404);
      if (targetVariantId) {
        const variant = await prisma.productVariant.findFirst({
          where: { id: targetVariantId, productId: targetProductId },
          select: { id: true },
        });
        if (!variant) throw new AppError("Variant does not belong to the selected product");
      }
      if (role === "COLOUR_SAMPLE" && !targetVariantId)
        throw new AppError("A colour sample must be assigned to a variant");
      if (role === "PRIMARY" && targetVariantId)
        throw new AppError("The primary image must be a product-level image");
      const original = await readObject(image.replacementFileKey ?? image.sourceFileKey);
      const key = uuid();
      const processed = await processImage(original, image.sourceName);
      await saveImage(key, processed);
      try {
        const saved = await prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM catalogue_import_images WHERE id = ${imageId} FOR UPDATE`;
          await tx.$queryRaw`SELECT id FROM products WHERE id=${targetProductId} FOR UPDATE`;
          const current = await tx.catalogueImportImage.findFirst({ where: { id: imageId, importId } });
          if (!current || current.reviewStatus !== "PENDING" || current.contentHash !== image.contentHash)
            throw new AppError("Image review changed while approving", 409);
          if (
            await tx.productImage.findFirst({
              where: {
                productId: targetProductId,
                variantId: targetVariantId ?? null,
                sourceImportImage: { contentHash: image.contentHash },
              },
            })
          )
            throw new AppError("This photo is already saved for that model or variant", 409);
          if (role === "PRIMARY")
            await tx.productImage.updateMany({
              where: { productId: targetProductId!, isPrimary: true },
              data: { isPrimary: false },
            });
          const link = await tx.productImage.create({
            data: {
              productId: targetProductId!,
              variantId: targetVariantId ?? null,
              kind: role === "COLOUR_SAMPLE" ? "COLOUR_SAMPLE" : "PHOTO",
              role: role ?? "SECONDARY",
              isPrimary: role === "PRIMARY",
              fileKey: key,
              sourceNote: `Manufacturer catalogue import ${importId}: ${image.sourceName}`,
              rightsStatus: "VERIFIED",
              rightsNote: rightsNote ?? null,
              rightsReviewedAt: new Date(),
              sourceImportImageId: image.id,
              uploadedById: req.user!.id,
            },
          });
          await tx.catalogueImportImage.update({
            where: { id: image.id },
            data: {
              proposedProductId: targetProductId,
              proposedVariantId: targetVariantId ?? null,
              reviewStatus: "APPROVED",
              rightsStatus: "VERIFIED",
              rightsNote: rightsNote ?? image.rightsNote,
              reviewedById: req.user!.id,
              reviewedAt: new Date(),
            },
          });
          return link;
        });
        res.status(201).json(saved);
      } catch (error) {
        await removeImage(key);
        throw error;
      }
      return;
    }
    const updated = await prisma.catalogueImportImage.update({
      where: { id: image.id, reviewStatus: "PENDING" },
      data: {
        ...(productId !== undefined && { proposedProductId: productId }),
        ...(variantId !== undefined && { proposedVariantId: variantId }),
        ...(rightsStatus !== undefined && { rightsStatus }),
        ...(rightsNote !== undefined && { rightsNote }),
        ...(decision === "REJECT" && {
          reviewStatus: "REJECTED",
          rejectedReason: rejectedReason ?? "Rejected during admin review",
        }),
        reviewedById: req.user!.id,
        reviewedAt: new Date(),
      },
    });
    res.json(updated);
  },
);
