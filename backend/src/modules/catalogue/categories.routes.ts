import { Router } from "express";
import { prisma } from "../../db.js";

export const categoriesRouter = Router();

// GET /api/categories -> list all categories
categoriesRouter.get("/", async (_req, res) => {
  const categories = await prisma.category.findMany({
    orderBy: { name: "asc" },
  });
  res.json(categories);
});

// POST /api/categories -> create a category
categoriesRouter.post("/", async (req, res) => {
  const name = String(req.body.name ?? "").trim();

  if (name === "") {
    return res.status(400).json({ error: "Category name is required" });
  }

  try {
    const category = await prisma.category.create({ data: { name } });
    res.status(201).json(category);
  } catch (err: any) {
    if (err.code === "P2002") {
      return res.status(409).json({ error: "This category already exists" });
    }
    throw err;
  }
});
