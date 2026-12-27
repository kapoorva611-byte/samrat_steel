import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import sharp from "sharp";
import { prisma } from "../../db.js";
import { requirePermission } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { AppError } from "../../errors.js";
import { readObject, removeObject } from "../../storage/imageStorage.js";
import { catalogueIndex, type Proposal } from "./catalogueSheet.js";
import { normal } from "../spreadsheets.js";
import { pdfReview, planPdf, sameModel, schedule, stageImage, uploadPdf, type Progress } from "./pdfDraft.js";

export const pdfReviewRouter = Router();
pdfReviewRouter.use(requirePermission("catalogue.manage"));
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1, fileSize: 100 * 1024 * 1024, fields: 4, fieldSize: 1024 },
});
const integer = z.number().int().positive().max(2147483647);
function id(value: unknown) {
  const result = integer.safeParse(Number(value));
  if (!result.success) throw new AppError("Invalid ID");
  return result.data;
}
async function findBatch(importId: number) {
  const batch = await prisma.catalogueImport.findUnique({ where: { id: importId } });
  if (!batch?.pdfProgress || !batch.sourceFileKey) throw new AppError("Catalogue PDF not found", 404);
  return { progress: batch.pdfProgress as unknown as Progress, key: batch.sourceFileKey };
}
pdfReviewRouter.post("/", upload.single("file"), async (req, res) => {
  if (!req.file) throw new AppError("Choose a PDF catalogue");
  res.status(202).json(await uploadPdf(req.file, req.body, req.user!.id));
});
pdfReviewRouter.post("/:id/retry", async (req, res) => {
  const importId = id(req.params.id);
  const { progress } = await findBatch(importId);
  if (progress.state !== "STOPPED" && !(progress.failed.length && progress.state === "READY"))
    throw new AppError("No failed pages to retry", 409);
  const updated = await prisma.catalogueImport.updateMany({
    where: { id: importId, pdfProgress: { path: ["state"], equals: progress.state } },
    data: { pdfProgress: { ...progress, state: "QUEUED" }, uploadError: null },
  });
  if (!updated.count) throw new AppError("Retry already running", 409);
  schedule(importId);
  res.sendStatus(202);
});

// Verify the reviewed snapshot in one pass, without importing products or photos.
pdfReviewRouter.post("/:id/verify-all", validateBody(z.object({
  rows: z.array(z.object({ id: integer, reviewedAt: z.string().nullable() })).min(1).max(20000),
})), async (req, res) => {
  const importId = id(req.params.id);
  const selected = new Map<number, string | null>(
    req.body.rows.map((r: { id: number; reviewedAt: string | null }) => [r.id, r.reviewedAt]),
  );
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM catalogue_imports WHERE id=${importId} FOR UPDATE`;
    const batch = await tx.catalogueImport.findUnique({ where: { id: importId } });
    if ((batch?.pdfProgress as unknown as Progress | null)?.state !== "READY")
      throw new AppError("Wait for the PDF to finish", 409);
    const rows = await tx.catalogueImportRow.findMany({
      where: { importId, status: { not: "REJECTED" } }, orderBy: { id: "asc" },
    });
    const data = (row: typeof rows[number]) => (row.reviewedData ?? row.extractedData) as unknown as Proposal;
    const match = await catalogueIndex(tx, rows.filter(r => selected.has(r.id)).map(data));
    const approved: number[] = [];
    for (const row of rows) {
      if (row.status !== "PENDING" || row.error || !selected.has(row.id) ||
          selected.get(row.id) !== (row.reviewedAt?.toISOString() ?? null)) continue;
      const old = row.matchInfo as { page: number; productId: number | null; newVariants: number; requiresReview?: boolean; overwrite?: string[] };
      const model = data(row);
      if (old.requiresReview || old.overwrite?.length || model.brand !== (batch!.pdfProgress as unknown as Progress).brand ||
          rows.some((other) => other.id !== row.id && sameModel(model, data(other)))) continue;
      const plan = planPdf(match, model, old.page, "");
      if (plan.status !== "APPROVED" || plan.matchInfo.productId !== old.productId ||
          plan.matchInfo.newVariants !== old.newVariants) continue;
      approved.push(row.id);
    }
    const { count } = await tx.catalogueImportRow.updateMany({
      where: { importId, id: { in: approved }, status: "PENDING" },
      data: { status: "APPROVED", reviewedById: req.user!.id, reviewedAt: new Date() },
    });
    return { verified: count, skipped: selected.size - count };
  }, { timeout: 60000 });
  res.json(result);
});

pdfReviewRouter.patch("/:id/rows/:rowId", validateBody(pdfReview), async (req, res) => {
  const importId = id(req.params.id),
    rowId = id(req.params.rowId);
  const { data, verify, ...options } = pdfReview.parse(req.body);
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM catalogue_imports WHERE id=${importId} FOR UPDATE`;
    const batch = await tx.catalogueImport.findUnique({ where: { id: importId } });
    const progress = batch?.pdfProgress as unknown as Progress | null;
    if (!progress || progress.state !== "READY") throw new AppError("Wait for the PDF to finish", 409);
    const row = await tx.catalogueImportRow.findFirst({ where: { id: rowId, importId } });
    if (!row || row.status === "IMPORTED") throw new AppError("Cannot edit this row", 409);
    const page = (row.matchInfo as { page: number }).page;
    const clean: Proposal = {
      ...JSON.parse(JSON.stringify(data)),
      brand: progress.brand,
      variants: data.variants.map((v) => Object.fromEntries(Object.entries(v).filter(([, val]) => val))),
    };
    const plan = planPdf(await catalogueIndex(tx, [clean], options.targetProductId ? [options.targetProductId] : []), clean, page, "", options);
    if (verify) {
      if (plan.error) throw new AppError(plan.error);
      if(plan.matchInfo.assignment && options.assignOption==null)
        throw new AppError("Choose how to handle the unlabelled stock.");
      const prior = row.matchInfo as {productId?:number;currentVersion?:string;variantVersion?:string};
      if((prior.productId && !plan.matchInfo.productId) || (plan.matchInfo.productId && (prior.productId!==plan.matchInfo.productId ||
         (prior.currentVersion && prior.currentVersion!==plan.matchInfo.currentVersion) ||
         (prior.variantVersion && prior.variantVersion!==plan.matchInfo.variantVersion))))
        throw new AppError("Save a draft and review the matched product first.",409);
      const other = await tx.catalogueImportRow.findMany({
        where: { importId, id: { not: rowId }, status: { in: ["APPROVED", "IMPORTED"] } },
        select: { extractedData: true, reviewedData: true },
      });
      if (other.some((o) => sameModel((o.reviewedData ?? o.extractedData) as unknown as Proposal, clean)))
        throw new AppError("Already listed. Edit the first model to add more options.", 409);
    }
    return tx.catalogueImportRow.update({
      where: { id: rowId },
      data: {
        ...plan,
        reviewedData: clean,
        status: verify ? "APPROVED" : plan.error ? "ERROR" : "PENDING",
        reviewedById: req.user!.id,
        reviewedAt: new Date(),
        decision: null,
      },
    });
  });
  res.json(result);
});

async function source(importId: number, page: number) {
  const { progress, key } = await findBatch(importId);
  if (!progress.done.includes(page)) throw new AppError("Page not available");
  const { originalPage } = await import("./pdfReader.js");
  return originalPage(await readObject(key), page);
}
pdfReviewRouter.get("/:id/page/:page", async (req, res) => {
  res
    .type("image/webp")
    .set("Cache-Control", "private")
    .send(await source(id(req.params.id), id(req.params.page)));
});
const percent = z.number().min(0).max(1);
const crop = z.object({
  page: integer,
  rowId: integer,
  x: percent,
  y: percent,
  w: percent.min(0.01),
  h: percent.min(0.01),
  colourCode: z.string().trim().min(1).max(30).optional(),
});
pdfReviewRouter.post("/:id/crop", validateBody(crop), async (req, res) => {
  const importId = id(req.params.id);
  const { page, rowId, x, y, w, h, colourCode } = crop.parse(req.body);
  if (x + w > 1.0001 || y + h > 1.0001) throw new AppError("Select an area inside the page");
  const row = await prisma.catalogueImportRow.findFirst({
    where: { importId, id: rowId, status: { not: "REJECTED" } },
  });
  if (!row) throw new AppError("Unknown model", 404);
  const { key } = await findBatch(importId);
  const original = await source(importId, page);
  const { width, height } = await sharp(original).metadata();
  const box = { x: x * width, y: y * height, w: w * width, h: h * height };
  const { cropBox } = await import("./pdfReader.js");
  const body = await sharp(original)
    .extract(cropBox(box, width, height))
    .webp({ lossless: true })
    .toBuffer();
  const saved: string[] = [];
  try {
    const asset = await stageImage(
      {
        rowKey: row.rowKey,
        body,
        box,
        method: "Manual crop",
        ...(colourCode ? { kind: "sample", code: colourCode } : { kind: "photo" }),
      },
      key,
      page,
      saved,
    );
    const image = await prisma.$transaction(async (tx) => {
      // Finalisation can finish while the page is being rendered.
      await tx.$queryRaw`SELECT id FROM catalogue_imports WHERE id=${importId} FOR UPDATE`;
      const current = await tx.catalogueImportRow.findFirst({
        where: { id: rowId, importId, status: { not: "REJECTED" } },
      });
      if (!current) throw new AppError("Model no longer available", 409);
      const productId = current.resultProductId;
      const variants = productId && colourCode ? (await tx.productVariant.findMany({
        where: { productId }, select: { id: true, colourCode: true },
      })).filter(v => normal(v.colourCode) === normal(colourCode)) : [];
      return tx.catalogueImportImage.create({
        data: {
          ...asset, importId, proposedProductId: productId,
          proposedVariantId: variants.length === 1 ? variants[0]!.id : null,
        },
      });
    });
    res.status(201).json({ id: image.id });
  } catch (e) {
    await Promise.allSettled(saved.map(removeObject));
    throw e;
  }
});

const palette = z.object({ verified: z.literal(true), ids: z.array(integer).min(1).max(300) });
pdfReviewRouter.post("/:id/library", validateBody(palette), async (req, res) => {
  const importId = id(req.params.id);
  const { progress } = await findBatch(importId);
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM catalogue_imports WHERE id=${importId} FOR UPDATE`;
    let brand = await tx.brand.findFirst({
      where: { name: { equals: progress.brand, mode: "insensitive" } },
    });
    if (!brand) brand = await tx.brand.create({ data: { name: progress.brand } });
    const known = new Set(
      (await tx.brandColour.findMany({ where: { brandId: brand.id } })).map((x) => normal(x.code)),
    );
    const images = await tx.catalogueImportImage.findMany({
      where: {
        id: { in: req.body.ids },
        importId,
        reviewStatus: "PENDING",
        extractionMetadata: { path: ["kind"], equals: "library" },
      },
    });
    const entries = [];
    for (const image of images) {
      const m = image.extractionMetadata as { code: string; name: string; shortCode: string; hex: string };
      if (known.has(normal(m.code))) continue;
      known.add(normal(m.code));
      entries.push({
        code: m.code,
        name: m.name,
        shortCode: m.shortCode,
        brandId: brand.id,
        swatchHex: m.hex,
        swatchImageId: image.id,
        sourceNote: "Catalogue " + importId + ", page " + image.sourcePage,
      });
    }
    const accepted = await tx.catalogueImportImage.updateMany({
      where: { id: { in: entries.map((e) => e.swatchImageId) }, reviewStatus: "PENDING" },
      data: {
        rightsStatus: "VERIFIED",
        reviewStatus: "APPROVED",
        reviewedAt: new Date(),
        reviewedById: req.user!.id,
      },
    });
    if (accepted.count !== entries.length)
      throw new AppError("Colour review changed. Refresh and try again.", 409);
    await tx.brandColour.createMany({ data: entries });
    return { added: entries.length, kept: images.length - entries.length };
  });
  res.json(result);
});
