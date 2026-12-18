import { Router } from "express";
import { prisma } from "../../db.js";
import { AppError } from "../../errors.js";
import { receiveStock } from "./stock.service.js";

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
