import { Router } from "express";
import { prisma } from "../../db.js";

export const brandsRouter = Router();

// GET /api/brands  -> list all brands
brandsRouter.get("/", async (req, res) => {
  const brands = await prisma.brand.findMany({ orderBy: { name: "asc" } });
  res.json(brands);
});

// POST /api/brands  -> create a brand
brandsRouter.post("/", async (req, res) => {
  const name = String(req.body.name ?? "").trim();

  if (name === "") {
    return res.status(400).json({ error: "Brand name is required" });
  }

  try {
    const brand = await prisma.brand.create({ data: { name } });
    res.status(201).json(brand);
  } catch (err: any) {
    if (err.code === "P2002") {
      return res.status(409).json({ error: "This brand already exists" });
    }
    throw err;
  }
});
