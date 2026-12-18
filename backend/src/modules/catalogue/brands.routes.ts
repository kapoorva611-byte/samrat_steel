import { Router } from "express";
import { prisma } from "../../db.js";
import { requirePermission } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { brandSchema } from "./brand.schemas.js";

export const brandsRouter = Router();

// GET /api/brands  -> list all brands
brandsRouter.get("/", requirePermission("catalogue.view"), async (req, res) => {
  const brands = await prisma.brand.findMany({ orderBy: { name: "asc" } });
  res.json(brands);
});

// POST /api/brands  -> create a brand
brandsRouter.post(
  "/",
  requirePermission("catalogue.manage"),
  validateBody(brandSchema),
  async (req, res) => {
  const brand = await prisma.brand.create({ data: { name: req.body.name } });
  res.status(201).json(brand);
  },
);
