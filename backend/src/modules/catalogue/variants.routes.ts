import { Router } from "express";
import { prisma } from "../../db.js";
import { requirePermission } from "../../middleware/auth.js";

export const variantsRouter = Router();

const PRICE_PATTERN = /^\d+(\.\d{1,2})?$/;

// PATCH /api/variants/:id
variantsRouter.patch("/:id", requirePermission("catalogue.manage"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    return res.status(400).json({ error: "Invalid variant id" });
  }

  const body = req.body ?? {};
  const data: any = {};
  if (body.colour !== undefined) data.colour = body.colour;
  if (body.size !== undefined) data.size = body.size;
  if (body.isActive !== undefined) {
    if (typeof body.isActive !== "boolean") {
      return res.status(400).json({ error: "isActive must be a boolean" });
    }
    data.isActive = body.isActive;
  }

  if (body.listPrice !== undefined) {
    const price = String(body.listPrice);
    if (!PRICE_PATTERN.test(price)) {
      return res
        .status(400)
        .json({ error: "listPrice must look like 850 or 850.50" });
    }
    data.listPrice = price;
  }

  if (body.reorderLevel !== undefined) {
    const level = Number(body.reorderLevel);
    if (!Number.isInteger(level) || level < 0) {
      return res.status(400).json({ error: "reorderLevel must be 0 or more" });
    }
    data.reorderLevel = level;
  }

  if (Object.keys(data).length === 0) {
    return res.status(400).json({ error: "Nothing to update" });
  }

  // A variant with stock cannot be deactivated.
  if (data.isActive === false) {
    const withStock = await prisma.stockLevel.count({
      where: { variantId: id, quantity: { gt: 0 } },
    });
    if (withStock > 0) {
      return res
        .status(409)
        .json({ error: "Cannot deactivate a variant that still has stock" });
    }
  }

  try {
    const variant = await prisma.productVariant.update({ where: { id }, data });
    res.json(variant);
  } catch (err: any) {
    if (err.code === "P2025") {
      return res.status(404).json({ error: "Variant not found" });
    }
    throw err;
  }
});
