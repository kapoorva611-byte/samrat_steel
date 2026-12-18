import { Router } from "express";
import { prisma } from "../../db.js";
import { requirePermission } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { godownSchema } from "./godown.schemas.js";

export const godownsRouter = Router();

// GET /api/godowns -> list all godowns
godownsRouter.get("/", requirePermission("stock.view"), async (_req, res) => {
  const godowns = await prisma.godown.findMany({
    orderBy: { name: "asc" },
  });
  res.json(godowns);
});

// POST /api/godowns -> create a godown
godownsRouter.post(
  "/",
  requirePermission("stock.adjust"),
  validateBody(godownSchema),
  async (req, res) => {
  const godown = await prisma.godown.create({
    data: {
      name: req.body.name,
      ...(req.body.address ? { address: req.body.address } : {}),
    },
  });
  res.status(201).json(godown);
  },
);
