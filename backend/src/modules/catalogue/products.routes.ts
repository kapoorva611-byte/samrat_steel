import { Router } from "express";
import { prisma } from "../../db.js";
import { Prisma } from "../../generated/prisma/client.js";
import { validateBody } from "../../middleware/validate.js";
import { productCreateSchema } from "./product.schemas.js";

export const productsRouter = Router();

// GET /api/products -> search, filter and paginate products
productsRouter.get("/", async (req, res) => {
  const search = String(req.query.search ?? "").trim();
  const brandId = req.query.brandId ? Number(req.query.brandId) : undefined;
  const categoryId = req.query.categoryId
    ? Number(req.query.categoryId)
    : undefined;
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));

  const where: Prisma.ProductWhereInput = {
    ...(req.query.includeInactive !== "true" && { isActive: true }),
    ...(brandId && { brandId }),
    ...(categoryId && { categoryId }),
    ...(search && {
      OR: [
        { name: { contains: search, mode: "insensitive" } },
        { brand: { name: { contains: search, mode: "insensitive" } } },
        {
          variants: {
            some: { sku: { contains: search, mode: "insensitive" } },
          },
        },
      ],
    }),
  };

  const [items, total] = await Promise.all([
    prisma.product.findMany({
      where,
      include: { brand: true, category: true, variants: true },
      orderBy: { name: "asc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.product.count({ where }),
  ]);

  res.json({ items, total, page, pageSize });
});

// POST /api/products -> create a product together with its variants
productsRouter.post("/", validateBody(productCreateSchema), async (req, res) => {
  const { name, description, brandId, categoryId, variants } = req.body;

  const product = await prisma.product.create({
    data: {
      name,
      brandId,
      categoryId,
      ...(description !== undefined ? { description } : {}),
      variants: {
        create: variants.map((variant: (typeof variants)[number]) => ({
          sku: variant.sku,
          listPrice: variant.listPrice,
          ...(variant.colour !== undefined ? { colour: variant.colour } : {}),
          ...(variant.size !== undefined ? { size: variant.size } : {}),
          ...(variant.reorderLevel !== undefined
            ? { reorderLevel: variant.reorderLevel }
            : {}),
          ...(variant.purchasePrice !== undefined
            ? { cost: { create: { purchasePrice: variant.purchasePrice } } }
            : {}),
        })),
      },
    },
    include: { variants: true },
  });
  res.status(201).json(product);
});

// PATCH /api/products/:id -> change some fields of a product
productsRouter.patch("/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    return res.status(400).json({ error: "Invalid product id" });
  }

  const body = req.body ?? {};
  const data: any = {};
  if (body.name !== undefined) data.name = String(body.name).trim();
  if (body.description !== undefined) data.description = body.description;
  if (body.brandId !== undefined) data.brandId = Number(body.brandId);
  if (body.categoryId !== undefined) data.categoryId = Number(body.categoryId);
  if (body.isActive !== undefined) {
    if (typeof body.isActive !== "boolean") {
      return res.status(400).json({ error: "isActive must be a boolean" });
    }
    data.isActive = body.isActive;
  }

  if (Object.keys(data).length === 0) {
    return res.status(400).json({ error: "Nothing to update" });
  }
  if (data.name === "") {
    return res.status(400).json({ error: "Name cannot be empty" });
  }

  try {
    const product = await prisma.product.update({
      where: { id },
      data,
      include: { brand: true, category: true, variants: true },
    });
    res.json(product);
  } catch (err: any) {
    if (err.code === "P2025") {
      return res.status(404).json({ error: "Product not found" });
    }
    if (err.code === "P2003") {
      return res.status(400).json({ error: "Brand or category does not exist" });
    }
    throw err;
  }
});
