import { Router } from "express";
import { prisma } from "../../db.js";
import { requirePermission } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { adjustStock, receiveStock, transferStock } from "./stock.service.js";
import {
  adjustmentSchema,
  receiptSchema,
  transferSchema,
} from "./stock.schemas.js";

export const stockRouter = Router();

// POST /api/stock/receipts -> record stock arriving in a godown
stockRouter.post(
  "/receipts",
  requirePermission("stock.receive"),
  validateBody(receiptSchema),
  async (req, res) => {
    const result = await receiveStock({ ...req.body, userId: req.user!.id });
    res.status(201).json(result);
  },
);

// POST /api/stock/transfers -> move stock between godowns
stockRouter.post(
  "/transfers",
  requirePermission("stock.transfer"),
  validateBody(transferSchema),
  async (req, res) => {
    const result = await transferStock({ ...req.body, userId: req.user!.id });
    res.status(201).json(result);
  },
);

// POST /api/stock/adjustments -> damage or count correction
stockRouter.post(
  "/adjustments",
  requirePermission("stock.adjust"),
  validateBody(adjustmentSchema),
  async (req, res) => {
    const result = await adjustStock({ ...req.body, userId: req.user!.id });
    res.status(201).json(result);
  },
);

// GET /api/stock/levels -> current stock, per variant per godown
stockRouter.get("/levels", requirePermission("stock.view"), async (_req, res) => {
  const levels = await prisma.stockLevel.findMany({
    include: {
      godown: true,
      variant: { include: { product: true } },
    },
    orderBy: [{ godownId: "asc" }, { variantId: "asc" }],
  });
  res.json(levels);
});

// GET /api/stock/movements -> history, newest first
stockRouter.get(
  "/movements",
  requirePermission("stock.view"),
  async (_req, res) => {
  const movements = await prisma.stockMovement.findMany({
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      godown: true,
      variant: { include: { product: true } },
      createdBy: { select: { id: true, name: true } },
    },
  });
  res.json(movements);
  },
);

// GET /api/stock/availability/:variantId -> stock of one variant in every godown
stockRouter.get(
  "/availability/:variantId",
  requirePermission("stock.view"),
  async (req, res) => {
  const variantId = Number(req.params.variantId);

  if (!Number.isInteger(variantId)) {
    return res.status(400).json({ error: "variantId must be a whole number" });
  }

  const variant = await prisma.productVariant.findUnique({
    where: { id: variantId },
    include: {
      product: { include: { brand: true } },
      stockLevels: true,
    },
  });

  if (!variant) {
    return res.status(404).json({ error: "Variant not found" });
  }

  const godowns = await prisma.godown.findMany({
    where: { isActive: true },
    orderBy: { name: "asc" },
  });

  const perGodown = godowns.map((g) => ({
    godownId: g.id,
    godown: g.name,
    quantity:
      variant.stockLevels.find((level) => level.godownId === g.id)?.quantity ?? 0,
  }));

  const total = perGodown.reduce((sum, godown) => sum + godown.quantity, 0);

  res.json({
    variantId: variant.id,
    sku: variant.sku,
    product: variant.product.name,
    brand: variant.product.brand.name,
    colour: variant.colour,
    size: variant.size,
    total,
    godowns: perGodown,
  });
  },
);
