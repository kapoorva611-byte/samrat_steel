import { skuGenerator } from "./sku.js";
import { createHash, randomUUID } from "node:crypto";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { prisma } from "../../db.js";
import { Prisma } from "../../generated/prisma/client.js";
import { AppError } from "../../errors.js";
import { canSetPrices, requirePermission } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { randomUUID as uuid } from "node:crypto";
import { stagePhotos } from "./catalogueMedia.js";
import { processImage, uploadLimit } from "./image.processing.js";
import { lockProductImages } from "./images.routes.js";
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
import { catalogueIndex, planCatalogue, updateChoices, type Proposal } from "./catalogueSheet.js";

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
            currentVersion?: string|null;
            variantVersion?: string|null;
          } | null;
          return (
            info?.rowNumbers &&
            info.productId === row.matchInfo.productId &&
            info.newVariants === row.matchInfo.newVariants &&
            info.currentVersion === row.matchInfo.currentVersion &&
            info.variantVersion === row.matchInfo.variantVersion &&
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
      const assets = await stagePhotos(parsed.images, saved);
      parsed.images.forEach((extracted, i) => {
        images.push({
          ...assets[i]!, sourceName: extracted.sourceName, sourceDocumentKey: key,
          sourcePage: extracted.page ?? null, sourceSheet: extracted.sheet ?? null,
          extractionMetadata: { ...extracted.metadata, optimized: true, ...(extracted.cell ? { cell: extracted.cell } : {}) },
          confidence: "LOW", matchEvidence: ["Confirm the spreadsheet row after importing the products."],
        });
      });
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
  const [batches, remaining] = await Promise.all([
    prisma.catalogueImport.findMany({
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
    prisma.catalogueImportRow.groupBy({
      by: ["importId"], where: { status: { in: ["PENDING", "ERROR", "APPROVED"] } },
      _count: true,
    }),
  ]);
  const counts = new Map(remaining.map(r => [r.importId, r._count]));
  res.json(batches.map(b => ({ ...b, remaining: counts.get(b.id) ?? 0 })));
});
// Private suggestions stay separate from the approved images returned to staff.
catalogueImportsRouter.get("/pending-photos", requirePermission("catalogue.manage"), async (_req, res) => {
  const images = await prisma.catalogueImportImage.findMany({
    where: {
      reviewStatus: "PENDING",
      rightsStatus: { not: "REJECTED" },
      proposedProductId: { not: null },
      confidence: { in: ["HIGH", "MEDIUM"] },
      // Identical printed chips can belong to different models. Reuse their stored bytes.
      OR: [{ duplicateOfImageId: null }, {
        proposedVariantId: { not: null }, extractionMetadata: { path: ["kind"], equals: "sample" },
      }],
      importBatch: { status: { in: ["COMPLETED", "PARTIALLY_IMPORTED"] } },
    },
    select: {
      id: true, importId: true, contentHash: true, sourcePage: true, sourceSheet: true,
      extractionMetadata: true,
      proposedProduct: { select: { id: true, name: true, modelCode: true, brand: { select: { name: true } } } },
      proposedVariant: { select: { id: true, productId: true, sku: true, colourCode: true,
        images: { where: { kind: "COLOUR_SAMPLE", approvalStatus: "APPROVED" }, select: { id: true }, take: 1 },
      } },
    },
    orderBy: [{ importId: "desc" }, { id: "asc" }],
  });
  const offered = new Set<number>();
  const photos = images.flatMap((image) => {
    const { proposedProduct: product, proposedVariant: variant } = image;
    const meta = image.extractionMetadata as { kind?: string; code?: string; anchor?: { row?: number } };
    // PDF crops have an explicit kind. Workbook photos have a matching row anchor.
    if (!product || (variant && variant.productId !== product.id)) return [];
    const sample = meta?.kind === "sample" && !!variant?.colourCode && normal(variant.colourCode) === normal(meta.code);
    if (sample && variant) {
      if (variant.images.length || offered.has(variant.id)) return [];
      offered.add(variant.id);
    }
    if (!sample && meta?.kind !== "photo" && !(meta?.kind == null && meta?.anchor?.row)) return [];
    return [{
      id: image.id, importId: image.importId, revision: image.contentHash,
      ...(sample && { sampleCode: variant.colourCode }),
      productId: product.id, variantId: variant?.id ?? null,
      name: product.name, brand: product.brand.name, modelCode: product.modelCode, sku: variant?.sku ?? null,
      page: image.sourcePage, sheet: image.sourceSheet, row: meta.anchor?.row ?? null,
    }];
  });
  res.set("Cache-Control", "private, no-store").json(photos);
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
      select: { thumbnailFileKey: true, replacementFileKey: true, sourceFileKey: true, sourceName: true, contentHash: true, extractionMetadata: true },
    });
    if (!image) throw new AppError("Import image not found", 404);
    if (req.query.revision && req.query.revision !== image.contentHash)
      throw new AppError("This photo changed. Refresh the preview.", 409);
    const large = req.query.size === "medium";
    const raw = await readObject(large ? image.replacementFileKey ?? image.sourceFileKey : image.thumbnailFileKey);
    const body = large && !(image.extractionMetadata as { optimized?: boolean })?.optimized
      ? (await processImage(raw, image.sourceName, true)).medium : raw;
    res.vary("Cookie")
      .set({
        "Content-Type": "image/webp",
        "Cache-Control": req.query.revision ? "private, max-age=300" : "private, no-store",
        "X-Content-Type-Options": "nosniff",
      })
      .send(body);
  },
);
catalogueImportsRouter.post(
  "/:id/images/:imageId/replacement",
  requirePermission("catalogue.manage"),
  multer({ storage: multer.memoryStorage(), limits: { fileSize: uploadLimit, files: 1 } }).single("file"),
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
    let updated;
    try {
      await saveObject(sourceKey, processed.medium, "image/webp");
      await saveObject(thumbnailKey, processed.thumb, "image/webp");
      updated = await prisma.catalogueImportImage.update({
        where: { id: current.id, reviewStatus: "PENDING", thumbnailFileKey: current.thumbnailFileKey, contentHash: current.contentHash },
        data: {
          replacementFileKey: sourceKey,
          thumbnailFileKey: thumbnailKey,
          contentHash: replacementHash,
          duplicateOfImageId: duplicate?.id ?? null,
          extractionMetadata: {
            ...(current.extractionMetadata as Record<string, unknown>),
            optimized: true,
            originalContentHash: (current.extractionMetadata as { originalContentHash?: string })?.originalContentHash ?? current.contentHash,
            replacedBy: req.user!.id,
            replacementName: req.file.originalname,
          },
        },
      });
    } catch (err) {
      await Promise.allSettled([sourceKey, thumbnailKey].map(removeObject));
      throw err;
    }
    await Promise.all([
      removeObject(current.thumbnailFileKey),
      ...(current.replacementFileKey ? [removeObject(current.replacementFileKey)] : []),
    ]);
    res.json(updated);
  },
);

const reviewSchema = updateChoices.extend({
  previewOnly: z.boolean().optional(),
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
    const resolving = req.body.previewOnly && req.body.targetProductId && (row.matchInfo as {canLink?:boolean})?.canLink;
    if (row.rowKey.startsWith("ai-") || (row.error && req.body.decision !== "REJECT" && !resolving))
      throw new AppError("Correct the file and upload it again");
    if (req.body.reviewedData && JSON.stringify(req.body.reviewedData) !== JSON.stringify(row.extractedData))
      throw new AppError("Correct the spreadsheet and upload again");
    if (row.status === "IMPORTED") throw new AppError("Imported rows cannot be edited", 409);
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM catalogue_imports WHERE id=${importId} FOR UPDATE`;
      const {decision,decisionNote,previewOnly}=req.body;
      let updated: Prisma.InputJsonObject | undefined;
      if(decision!=="REJECT"){
        const proposed=row.extractedData as unknown as Proposal;
        const prior=row.matchInfo as {productId:number|null;currentVersion?:string;variantVersion?:string;rowNumbers?:number[]};
        if(!prior.rowNumbers) throw new AppError("Upload a new spreadsheet first.");
        const options=updateChoices.parse(req.body);
        const match=await catalogueIndex(tx,[proposed],options.targetProductId?[options.targetProductId]:[]);
        const info=match(proposed,options);
        if(!previewOnly){
          if(info.productId!==prior.productId || (info.productId && (decision!=="UPDATE" ||
            info.review.currentVersion!==prior.currentVersion || info.review.variantVersion!==prior.variantVersion)))
            throw new AppError("Refresh the match and check this product again.",409);
          if(info.review.assignment && options.assignOption==null)
            throw new AppError("Choose how to handle the unlabelled stock.");
        }
        updated=JSON.parse(JSON.stringify({...info.review,productId:info.productId,newVariants:info.additions.length,
          newBrand:!info.brandId,newCategory:!info.categoryId,rowNumbers:prior.rowNumbers}));
      }
      return tx.catalogueImportRow.update({
        where: { id: rowId, status: row.status, reviewedAt: row.reviewedAt },
        data: {
          ...(updated && {matchInfo:updated,error:null}),
          decision: previewOnly ? null : decision,
          decisionNote,
          reviewedById: req.user!.id,
          reviewedAt: new Date(),
          status: decision==="REJECT"?"REJECTED":previewOnly?"PENDING":"APPROVED",
        },
      });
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
      const candidates = await tx.catalogueImportRow.findMany({
        where: {
          importId: id,
          status: { in: bulk ? ["PENDING", "APPROVED"] : ["APPROVED"] },
          error: null,
          NOT: { rowKey: { startsWith: "ai-" } },
        },
        orderBy: { id: "asc" },
      });
      // Bulk approval cannot accept changes to existing product details.
      const rows=candidates.filter(row=>row.status==="APPROVED" || !(row.matchInfo as {requiresReview?:boolean}).requiresReview);
      if (!rows.length) return { imported: 0, status: batch.status };
      // Recheck model identities under a write lock, including concurrent manual changes.
      await tx.$executeRaw`LOCK TABLE brands, categories, products, product_variants IN SHARE ROW EXCLUSIVE MODE`;
      const choices=rows.map(row=>updateChoices.parse(row.matchInfo));
      const match = await catalogueIndex(tx, rows.map(row => ((pdf && row.reviewedData) || row.extractedData) as unknown as Proposal),
        choices.flatMap(option=>option.targetProductId?[option.targetProductId]:[]));
      const plans = rows.map((row,index) => {
        const data = ((pdf && row.reviewedData) || row.extractedData) as unknown as Proposal;
        if (!data.brand || !data.category || !Array.isArray(data.specifications))
          throw new AppError("This preview predates spreadsheet validation. Upload a corrected sheet.");
        const options=choices[index]!;
        const info = match(data,options);
        const prior = row.matchInfo as {
          productId: number | null;
          newVariants: number;
          currentVersion?: string;
          variantVersion?: string;
        };
        if (info.productId && (info.review.requiresReview || options.overwrite.length || prior.currentVersion) &&
            ((info.review.requiresReview && row.status!=="APPROVED") || prior.currentVersion!==info.review.currentVersion ||
             prior.variantVersion!==info.review.variantVersion || (info.review.assignment && options.assignOption==null)))
          throw new AppError("Details changed since preview. Check " + data.name + " again.", 409);
        if (info.productId !== prior.productId || info.additions.length !== prior.newVariants)
          throw new AppError(
            pdf
              ? "Catalogue changed. Review " + data.name + " again."
              : "Catalogue changed since preview. Upload the file again to refresh row " + row.rowKey,
            409,
          );
        return { row, data, info, overwrite:options.overwrite.filter(field=>field in info.review.changes || field==="variants") };
      });
      const ids=plans.flatMap(p=>p.info.productId?[p.info.productId]:[]);
      const previouslyImported=ids.length && await tx.catalogueImportRow.findFirst({
        where:{importId:id,status:"IMPORTED",resultProductId:{in:ids}},select:{id:true},
      });
      if (previouslyImported || new Set(ids).size!==ids.length || (pdf && plans.some((p, i) =>
        plans.slice(0, i).some(other=>sameModel(p.data,other.data)))))
        throw new AppError("Repeated model. Skip or correct the duplicate before approval.", 409);
      const brands = new Map(plans.map((p) => [normal(p.data.brand), p.data.brand]));
      const categories = new Map(plans.filter(p=>!p.info.productId||p.overwrite.includes("category")).map((p) => [normal(p.data.category), p.data.category]));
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
      const generate = await skuGenerator(tx, plans.flatMap(({ info }) => [
        ...(info.product?.variants ?? []), ...info.additions,
      ]));
      for (const { row, data, info, overwrite } of plans) {
        const brandId = info.brandId ?? createdBrands.find((b) => normal(b.name) === normal(data.brand))!.id;
        const categoryId =
          (info.product && !overwrite.includes("category") ? info.product.categoryId : info.categoryId) ?? createdCategories.find((b) => normal(b.name) === normal(data.category))!.id;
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
        if (info.productId && overwrite.some(field=>field!=="variants"))
          await tx.product.update({
            where: { id: productId },
            data: {
              ...(overwrite.includes("name") && {name:data.name}),
              ...(overwrite.includes("category") && {categoryId}),
              ...(overwrite.includes("description") && data.description && { description: data.description }),
              ...(overwrite.includes("modelCode") && data.modelCode && { modelCode: data.modelCode }),
              ...(overwrite.includes("series") && data.series && { series: data.series }),
              ...(overwrite.includes("specifications") &&
                data.specifications.length > 0 && { specifications: data.specifications }),
            },
          });
        // Only enrich descriptive fields. Keep each existing SKU, price and stock owner.
        for(const change of info.review.variantChanges){
          if(change.index!==info.review.assignOption && !overwrite.includes("variants")) continue;
          await tx.productVariant.update({
            where:{id:change.id,productId,isActive:true},
            data:change.fields,
          });
        }
        links.push({ id: row.id, product: productId });
        info.additions.forEach((v, index) =>
          variants.push({
            ...v,
            productId,
            sku: v.sku || generate(productId, (info.product?.variants.length ?? 0) + index + 1),
          }),
        );
      }
      if (!canSetPrices(req.user!) && variants.some(v => v.listPrice != null)) throw new AppError("Only Admin can set prices", 403);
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
          select: { id: true, productId: true, colourCode: true },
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
  revision: z.string().max(64).optional(),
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
      if (req.body.revision !== undefined && (
        req.body.revision !== image.contentHash || targetProductId !== image.proposedProductId ||
        targetVariantId !== image.proposedVariantId || image.rightsStatus === "REJECTED"
      )) throw new AppError("This photo changed. Review it again.", 409);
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
      const optimized = (image.extractionMetadata as { optimized?: boolean })?.optimized;
      const key = optimized ? "import-" + image.id : uuid();
      try {
        if (!optimized) {
          const original = await readObject(image.replacementFileKey ?? image.sourceFileKey);
          await saveImage(key, await processImage(original, image.sourceName, true));
        }
        const saved = await prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM catalogue_import_images WHERE id = ${imageId} FOR UPDATE`;
          await lockProductImages(tx, targetProductId);
          await tx.$queryRaw`SELECT id FROM products WHERE id=${targetProductId} FOR UPDATE`;
          const current = await tx.catalogueImportImage.findFirst({ where: { id: imageId, importId } });
          if (!current || current.reviewStatus !== "PENDING" || current.contentHash !== image.contentHash || current.thumbnailFileKey !== image.thumbnailFileKey ||
              current.proposedProductId !== image.proposedProductId || current.proposedVariantId !== image.proposedVariantId ||
              current.rightsStatus !== image.rightsStatus)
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
          if (role === "COLOUR_SAMPLE" && await tx.productImage.findFirst({
            where: { variantId: targetVariantId, kind: "COLOUR_SAMPLE", approvalStatus: "APPROVED" },
          })) throw new AppError("This variant already has a colour sample. Review it in Products.", 409);
          if (role === "PRIMARY")
            await tx.productImage.updateMany({
              where: { productId: targetProductId!, isPrimary: true },
              data: { isPrimary: false },
            });
          const last = await tx.productImage.aggregate({ where: { productId: targetProductId }, _max: { position: true } });
          const main = role === "PRIMARY" || (!targetVariantId && (!role || role === "SECONDARY") &&
            !(await tx.productImage.findFirst({
              where: { productId: targetProductId, variantId: null, kind: "PHOTO", isPrimary: true, approvalStatus: "APPROVED" },
              select: { id: true },
            })));
          const link = await tx.productImage.create({
            data: {
              productId: targetProductId!,
              variantId: targetVariantId ?? null,
              kind: role === "COLOUR_SAMPLE" ? "COLOUR_SAMPLE" : "PHOTO",
              role: main ? "PRIMARY" : role ?? "SECONDARY",
              isPrimary: main,
              position: (last._max.position ?? -1) + 1,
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
        res.status(201).json({ id: saved.id, productId: saved.productId, variantId: saved.variantId, isPrimary: saved.isPrimary, kind: saved.kind });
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
