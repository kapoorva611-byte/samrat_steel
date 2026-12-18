import { Router } from "express";
import { prisma } from "../../db.js";
import { requirePermission } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { categorySchema } from "./category.schemas.js";

export const categoriesRouter = Router();

// GET /api/categories -> list all categories
categoriesRouter.get("/", requirePermission("catalogue.view"), async (_req, res) => {
  const categories = await prisma.category.findMany({
    orderBy: { name: "asc" },
  });
  res.json(categories);
});

// POST /api/categories -> create a category
categoriesRouter.post(
  "/",
  requirePermission("catalogue.manage"),
  validateBody(categorySchema),
  async (req, res) => {
  const category = await prisma.category.create({
    data: { name: req.body.name },
  });
  res.status(201).json(category);
  },
);
