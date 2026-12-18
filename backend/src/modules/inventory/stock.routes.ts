import { Router } from "express";
import { prisma } from "../../db.js";
import { AppError } from "../../errors.js";
import { adjustStock, receiveStock, transferStock } from "./stock.service.js";

export const stockRouter = Router();

// POST /api/stock/receipts -> record stock arriving in a godown
stockRouter.post("/receipts", async (req, res) => {
  try {
    const result = await receiveStock({
      variantId: Number(req.body.variantId),
      godownId: Number(req.body.godownId),
      quantity: Number(req.body.quantity),
      note: req.body.note,
    });
    res.status(201).json(result);
  } catch (err: any) {
    if (err instanceof AppError) {
      return res.status(err.status).json({ error: err.message });
    }
    if (err.code === "P2003") {
      return res.status(400).json({ error: "Variant or godown does not exist" });
    }
    throw err;
  }
});

// POST /api/stock/transfers -> move stock between godowns
stockRouter.post("/transfers", async (req, res) => {
  try {
    const result = await transferStock({
      variantId: Number(req.body.variantId),
      fromGodownId: Number(req.body.fromGodownId),
      toGodownId: Number(req.body.toGodownId),
      quantity: Number(req.body.quantity),
      note: req.body.note,
    });
    res.status(201).json(result);
  } catch (err: any) {
    if (err instanceof AppError) {
      return res.status(err.status).json({ error: err.message });
    }
    if (err.code === "P2003") {
      return res.status(400).json({ error: "Variant or godown does not exist" });
    }
    throw err;
  }
});

// POST /api/stock/adjustments -> damage or count correction
stockRouter.post("/adjustments", async (req, res) => {
  try {
    const result = await adjustStock({
      variantId: Number(req.body.variantId),
      godownId: Number(req.body.godownId),
      quantityChange: Number(req.body.quantityChange),
      reason: req.body.reason,
      note: String(req.body.note ?? ""),
    });
    res.status(201).json(result);
  } catch (err: any) {
    if (err instanceof AppError) {
      return res.status(err.status).json({ error: err.message });
    }
    if (err.code === "P2003") {
      return res.status(400).json({ error: "Variant or godown does not exist" });
    }
    throw err;
  }
});

// GET /api/stock/levels -> current stock, per variant per godown
stockRouter.get("/levels", async (_req, res) => {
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
stockRouter.get("/movements", async (_req, res) => {
  const movements = await prisma.stockMovement.findMany({
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  res.json(movements);
});

// GET /api/stock/availability/:variantId -> stock of one variant in every godown
stockRouter.get("/availability/:variantId", async (req, res) => {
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
});
