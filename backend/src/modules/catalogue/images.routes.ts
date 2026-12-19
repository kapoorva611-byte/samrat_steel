import { randomUUID } from "node:crypto";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { prisma } from "../../db.js";
import { Prisma } from "../../generated/prisma/client.js";
import { AppError } from "../../errors.js";
import { requireAnyPermission, requirePermission } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { imageDir, imageFileName, removeImage, saveImage } from "../../storage/imageStorage.js";
import { processImage } from "./image.processing.js";

export const productImagesRouter = Router();
export const imageFilesRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024, files: 6 },
});

const imageSelect = {
  id: true,
  productId: true,
  variantId: true,
  isPrimary: true,
  position: true,
  sourceNote: true,
  createdAt: true,
} as const;

function parseId(value: unknown, what: string) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new AppError(`Invalid ${what} id`);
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
  // Serialize primary-photo changes for this product, including concurrent uploads.
  await tx.$queryRaw<{ locked: number }[]>`
    SELECT 1::int AS locked
    FROM (SELECT pg_advisory_xact_lock(6072026, ${productId})) AS product_lock
  `;
}

async function ensurePrimary(tx: Prisma.TransactionClient, productId: number) {
  const wholeProduct = await tx.productImage.findMany({
    where: { productId, variantId: null },
    orderBy: [{ position: "asc" }, { id: "asc" }],
    select: { id: true, isPrimary: true },
  });
  const first = wholeProduct[0];
  if (!first || wholeProduct.some((image) => image.isPrimary)) return;

  await tx.productImage.update({
    where: { id: first.id },
    data: { isPrimary: true },
  });
}

productImagesRouter.get(
  "/:productId/images",
  requirePermission("catalogue.view"),
  async (req, res) => {
    res.json(await listImages(parseId(req.params.productId, "product")));
  },
);

productImagesRouter.post(
  "/:productId/images",
  requirePermission("catalogue.manage"),
  upload.array("images", 6),
  async (req, res) => {
    const productId = parseId(req.params.productId, "product");
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (files.length === 0) throw new AppError("Choose at least one photo");

    const body = req.body ?? {};
    const variantId = body.variantId ? Number(body.variantId) : null;
    if (variantId !== null && (!Number.isSafeInteger(variantId) || variantId <= 0)) {
      throw new AppError("Invalid variant");
    }
    const sourceNote =
      typeof body.sourceNote === "string" ? body.sourceNote.trim().slice(0, 200) || null : null;

    const product = await prisma.product.findUnique({
      where: { id: productId },
      select: { variants: { select: { id: true } } },
    });
    if (!product) throw new AppError("Product not found", 404);
    if (variantId !== null && !product.variants.some((variant) => variant.id === variantId)) {
      throw new AppError("That variant does not belong to this product");
    }

    const processed: { key: string; thumb: Buffer; medium: Buffer }[] = [];
    for (const file of files) {
      processed.push({ key: randomUUID(), ...(await processImage(file.buffer, file.originalname)) });
    }

    const written: string[] = [];
    try {
      for (const image of processed) {
        written.push(image.key);
        await saveImage(image.key, image);
      }

      await prisma.$transaction(async (tx) => {
        await lockProductImages(tx, productId);
        const last = await tx.productImage.aggregate({
          where: { productId },
          _max: { position: true },
        });
        let position = (last._max.position ?? -1) + 1;

        for (const image of processed) {
          await tx.productImage.create({
            data: {
              productId,
              variantId,
              fileKey: image.key,
              position: position++,
              sourceNote,
              uploadedById: req.user!.id,
            },
          });
        }
        await ensurePrimary(tx, productId);
      });
    } catch (error) {
      await Promise.all(written.map(removeImage));
      throw error;
    }

    res.status(201).json(await listImages(productId));
  },
);

const orderSchema = z.object({
  imageIds: z.array(z.number().int().positive()).min(1).max(200),
});

productImagesRouter.put(
  "/:productId/images/order",
  requirePermission("catalogue.manage"),
  validateBody(orderSchema),
  async (req, res) => {
    const productId = parseId(req.params.productId, "product");
    const ids: number[] = req.body.imageIds;
    await prisma.$transaction(async (tx) => {
      await lockProductImages(tx, productId);
      const existing = await tx.productImage.findMany({ where: { productId }, select: { id: true } });
      const sameSet =
        ids.length === existing.length &&
        new Set(ids).size === ids.length &&
        existing.every((image) => ids.includes(image.id));
      if (!sameSet) {
        throw new AppError("The list must contain every photo of this product exactly once");
      }
      for (const [position, id] of ids.entries()) {
        await tx.productImage.update({ where: { id }, data: { position } });
      }
    });
    res.json(await listImages(productId));
  },
);

imageFilesRouter.get(
  "/:id/:size",
  requireAnyPermission("catalogue.view", "stock.view"),
  async (req, res) => {
    const id = parseId(req.params.id, "image");
    const size = req.params.size;
    if (size !== "thumb" && size !== "medium") throw new AppError("Size must be thumb or medium");

    const image = await prisma.productImage.findUnique({ where: { id }, select: { fileKey: true } });
    if (!image) throw new AppError("Photo not found", 404);

    res.sendFile(
      imageFileName(image.fileKey, size),
      {
        root: imageDir(),
        headers: {
          "Cache-Control": "private, max-age=31536000, immutable",
          "X-Content-Type-Options": "nosniff",
        },
      },
      (error) => {
        if (error && !res.headersSent) res.status(404).json({ error: "Photo file not found" });
      },
    );
  },
);

const patchSchema = z.object({
  isPrimary: z.literal(true).optional(),
  variantId: z.number().int().positive().nullable().optional(),
  sourceNote: z.string().trim().max(200).nullable().optional(),
});

imageFilesRouter.patch(
  "/:id",
  requirePermission("catalogue.manage"),
  validateBody(patchSchema),
  async (req, res) => {
    const id = parseId(req.params.id, "image");
    const { isPrimary, variantId, sourceNote } = req.body;
    if (Object.keys(req.body).length === 0) throw new AppError("Nothing to update");

    const productId = await prisma.$transaction(async (tx) => {
      const initial = await tx.productImage.findUnique({ where: { id } });
      if (!initial) throw new AppError("Photo not found", 404);
      await lockProductImages(tx, initial.productId);
      const image = await tx.productImage.findUnique({ where: { id } });
      if (!image) throw new AppError("Photo not found", 404);

      if (variantId !== undefined) {
        if (variantId !== null) {
          const variant = await tx.productVariant.findFirst({
            where: { id: variantId, productId: image.productId },
            select: { id: true },
          });
          if (!variant) throw new AppError("That variant does not belong to this product");
        }
        await tx.productImage.update({
          where: { id },
          data: { variantId, ...(variantId !== null ? { isPrimary: false } : {}) },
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
  },
);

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
