import { randomUUID } from "node:crypto";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { prisma } from "../../db.js";
import { Prisma } from "../../generated/prisma/client.js";
import { AppError } from "../../errors.js";
import { requireAnyPermission, requirePermission } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { imageFileName, readImage, removeImage, saveImage } from "../../storage/imageStorage.js";
import { processImage } from "./image.processing.js";

export const productImagesRouter = Router(); // mounted at /api/products
export const imageFilesRouter = Router(); // mounted at /api/images

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024, files: 6 },
});

// The storage key is left out on purpose: the browser never needs to know it
const imageSelect = {
  id: true,
  productId: true,
  variantId: true,
  kind: true,
  isPrimary: true,
  position: true,
  sourceNote: true,
  role: true,
  approvalStatus: true,
  rightsStatus: true,
  rightsNote: true,
  rightsReviewedAt: true,
  createdAt: true,
} as const;

function parseId(value: unknown, what: string) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new AppError(`Invalid ${what} id`);
  return id;
}

function listImages(productId: number) {
  return prisma.productImage.findMany({
    where: { productId },
    orderBy: [{ position: "asc" }, { id: "asc" }],
    select: imageSelect,
  });
}

async function lockProductImages(tx: Prisma.TransactionClient, productId: number) {
  await tx.$queryRaw<{ locked: number }[]>`
    SELECT 1::int AS locked
    FROM (SELECT pg_advisory_xact_lock(6072026, ${productId})) AS product_lock
  `;
}

// Rule: if a product has photos of the whole product, exactly one of them is the main photo.
// (Colour samples always belong to a variant, so they are never part of this rule.)
async function ensurePrimary(tx: Prisma.TransactionClient, productId: number) {
  const wholeProduct = await tx.productImage.findMany({
    where: { productId, variantId: null, kind: "PHOTO" },
    orderBy: [{ position: "asc" }, { id: "asc" }],
    select: { id: true, isPrimary: true },
  });
  const first = wholeProduct[0];
  if (!first || wholeProduct.some((i) => i.isPrimary)) return;
  await tx.productImage.update({ where: { id: first.id }, data: { isPrimary: true } });
}

// ---------- product-scoped routes ----------

productImagesRouter.get("/:productId/images", requirePermission("catalogue.view"), async (req, res) => {
  res.json(await listImages(parseId(req.params.productId, "product")));
});

productImagesRouter.post(
  "/:productId/images",
  requirePermission("catalogue.manage"),
  upload.array("images", 6),
  async (req, res) => {
    const productId = parseId(req.params.productId, "product");
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (files.length === 0) throw new AppError("Choose at least one photo");

    const body = req.body ?? {};
    if (body.kind !== undefined && body.kind !== "PHOTO" && body.kind !== "COLOUR_SAMPLE") {
      throw new AppError("Photo kind must be PHOTO or COLOUR_SAMPLE");
    }
    const kind = body.kind === "COLOUR_SAMPLE" ? "COLOUR_SAMPLE" : "PHOTO";
    const variantId = body.variantId ? Number(body.variantId) : null;
    if (variantId !== null && !Number.isInteger(variantId)) throw new AppError("Invalid variant");
    const sourceNote =
      typeof body.sourceNote === "string" ? body.sourceNote.trim().slice(0, 200) || null : null;

    if (kind === "COLOUR_SAMPLE") {
      if (variantId === null) throw new AppError("A colour sample must belong to one variant");
      if (files.length !== 1) throw new AppError("Upload one colour sample at a time");
    }

    const product = await prisma.product.findUnique({
      where: { id: productId },
      select: { variants: { select: { id: true } } },
    });
    if (!product) throw new AppError("Product not found", 404);
    if (variantId !== null && !product.variants.some((v) => v.id === variantId)) {
      throw new AppError("That variant does not belong to this product");
    }

    // Check and resize every photo first, so one bad file saves nothing
    const processed: { key: string; thumb: Buffer; medium: Buffer }[] = [];
    for (const file of files) {
      processed.push({ key: randomUUID(), ...(await processImage(file.buffer, file.originalname)) });
    }

    const written: string[] = [];
    let replaced: string[] = [];
    try {
      for (const p of processed) {
        written.push(p.key);
        await saveImage(p.key, p);
      }

      replaced = await prisma.$transaction(async (tx) => {
        await lockProductImages(tx, productId);
        // A variant has only one colour sample: a new one replaces the old one
        let oldKeys: string[] = [];
        if (kind === "COLOUR_SAMPLE") {
          const old = await tx.productImage.findMany({
            where: { variantId, kind: "COLOUR_SAMPLE" },
            select: { id: true, fileKey: true },
          });
          await tx.productImage.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
          oldKeys = old.map((o) => o.fileKey);
        }

        const last = await tx.productImage.aggregate({ where: { productId }, _max: { position: true } });
        let position = (last._max.position ?? -1) + 1;

        for (const p of processed) {
          await tx.productImage.create({
            data: {
              productId,
              variantId,
              kind,
              fileKey: p.key,
              position: position++,
              sourceNote,
              uploadedById: req.user!.id,
            },
          });
        }
        await ensurePrimary(tx, productId);
        return oldKeys;
      });
    } catch (err) {
      await Promise.all(written.map(removeImage));
      throw err;
    }

    await Promise.all(replaced.map(removeImage));
    res.status(201).json(await listImages(productId));
  }
);

const orderSchema = z.object({ imageIds: z.array(z.number().int().positive()).min(1).max(200) });

// Only photos can be reordered. Colour samples are not part of the photo order.
productImagesRouter.put(
  "/:productId/images/order",
  requirePermission("catalogue.manage"),
  validateBody(orderSchema),
  async (req, res) => {
    const productId = parseId(req.params.productId, "product");
    const ids: number[] = req.body.imageIds;

    await prisma.$transaction(async (tx) => {
      await lockProductImages(tx, productId);
      const existing = await tx.productImage.findMany({
        where: { productId, kind: "PHOTO" },
        select: { id: true },
      });
      const sameSet =
        ids.length === existing.length &&
        new Set(ids).size === ids.length &&
        existing.every((image) => ids.includes(image.id));
      if (!sameSet) throw new AppError("The list must contain every photo of this product exactly once");
      for (const [position, id] of ids.entries()) {
        await tx.productImage.update({ where: { id }, data: { position } });
      }
    });
    res.json(await listImages(productId));
  }
);

// ---------- photo-scoped routes ----------

imageFilesRouter.get("/:id/:size", requireAnyPermission("catalogue.view", "stock.view"), async (req, res) => {
  const id = parseId(req.params.id, "image");
  const size = req.params.size;
  if (size !== "thumb" && size !== "medium") throw new AppError("Size must be thumb or medium");

  const image = await prisma.productImage.findUnique({ where: { id }, select: { fileKey: true } });
  if (!image) throw new AppError("Photo not found", 404);

  try {
    res.set({ "Content-Type": "image/webp", "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" });
    res.send(await readImage(image.fileKey, size));
  } catch {
    throw new AppError("Photo file not found", 404);
  }
});

const patchSchema = z.object({
  isPrimary: z.literal(true).optional(),
  variantId: z.number().int().positive().nullable().optional(),
  sourceNote: z.string().trim().max(200).nullable().optional(),
});

imageFilesRouter.patch("/:id", requirePermission("catalogue.manage"), validateBody(patchSchema), async (req, res) => {
  const id = parseId(req.params.id, "image");
  const { isPrimary, variantId, sourceNote } = req.body;
  if (Object.keys(req.body).length === 0) throw new AppError("Nothing to update");

  const productId = await prisma.$transaction(async (tx) => {
    const initial = await tx.productImage.findUnique({ where: { id } });
    if (!initial) throw new AppError("Photo not found", 404);
    await lockProductImages(tx, initial.productId);
    const image = await tx.productImage.findUnique({ where: { id } });
    if (!image) throw new AppError("Photo not found", 404);

    if (image.kind === "COLOUR_SAMPLE" && (isPrimary || variantId !== undefined)) {
      throw new AppError("A colour sample belongs to one variant. Delete it and upload it again to change that.");
    }

    if (variantId !== undefined) {
      if (variantId !== null) {
        const ok = await tx.productVariant.findFirst({
          where: { id: variantId, productId: image.productId },
          select: { id: true },
        });
        if (!ok) throw new AppError("That variant does not belong to this product");
      }
      await tx.productImage.update({
        where: { id },
        data: { variantId, ...(variantId !== null && { isPrimary: false }) },
      });
    }

    if (sourceNote !== undefined) {
      await tx.productImage.update({ where: { id }, data: { sourceNote: sourceNote || null } });
    }

    if (isPrimary) {
      const current = await tx.productImage.findUniqueOrThrow({ where: { id } });
      if (current.variantId !== null) {
        throw new AppError("Only photos of the whole product can be the main photo");
      }
      await tx.productImage.updateMany({
        where: { productId: image.productId, isPrimary: true },
        data: { isPrimary: false },
      });
      await tx.productImage.update({ where: { id }, data: { isPrimary: true } });
    }

    await ensurePrimary(tx, image.productId);
    return image.productId;
  });

  res.json(await listImages(productId));
});

imageFilesRouter.delete("/:id", requirePermission("catalogue.manage"), async (req, res) => {
  const id = parseId(req.params.id, "image");
  const removed = await prisma.$transaction(async (tx) => {
    const initial = await tx.productImage.findUnique({ where: { id } });
    if (!initial) throw new AppError("Photo not found", 404);
    await lockProductImages(tx, initial.productId);
    const image = await tx.productImage.findUnique({ where: { id } });
    if (!image) throw new AppError("Photo not found", 404);
    await tx.productImage.delete({ where: { id } });
    await ensurePrimary(tx, image.productId);
    return image;
  });
  await removeImage(removed.fileKey);
  res.json(await listImages(removed.productId));
});
