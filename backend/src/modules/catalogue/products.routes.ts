import { Router } from "express";
import { prisma } from "../../db.js";

export const productsRouter = Router();

// GET /api/products -> list products with brand, category and variants
productsRouter.get("/", async (_req, res) => {
  const products = await prisma.product.findMany({
    include: { brand: true, category: true, variants: true },
    orderBy: { name: "asc" },
  });
  res.json(products);
});

// POST /api/products -> create a product together with its variants
productsRouter.post("/", async (req, res) => {
  const { name, description, brandId, categoryId, variants } = req.body;

  if (!name || !brandId || !categoryId) {
    return res
      .status(400)
      .json({ error: "name, brandId and categoryId are required" });
  }
  if (!Array.isArray(variants) || variants.length === 0) {
    return res.status(400).json({ error: "A product needs at least one variant" });
  }

  try {
    const product = await prisma.product.create({
      data: {
        name: String(name).trim(),
        description,
        brandId: Number(brandId),
        categoryId: Number(categoryId),
        variants: {
          create: variants.map((v: any) => ({
            sku: String(v.sku).trim(),
            colour: v.colour,
            size: v.size,
            reorderLevel: v.reorderLevel,
            listPrice: v.listPrice,
            ...(v.purchasePrice !== undefined
              ? { cost: { create: { purchasePrice: v.purchasePrice } } }
              : {}),
          })),
        },
      },
      include: { variants: true },
    });
    res.status(201).json(product);
  } catch (err: any) {
    if (err.code === "P2002") {
      return res
        .status(409)
        .json({ error: "A variant with this SKU already exists" });
    }
    if (err.code === "P2003") {
      return res.status(400).json({ error: "Brand or category does not exist" });
    }
    throw err;
  }
});
