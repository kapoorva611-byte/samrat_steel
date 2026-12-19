import { Router } from "express";
import { prisma } from "../../db.js";
import { Prisma } from "../../generated/prisma/client.js";
import { validateBody } from "../../middleware/validate.js";
import { requirePermission } from "../../middleware/auth.js";
import { productCreateSchema } from "./product.schemas.js";

export const productsRouter = Router();

function parsePositiveIntegerQuery(value: unknown): number | undefined | null {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return null;

  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

// GET /api/products -> search, filter and paginate products
productsRouter.get("/", requirePermission("catalogue.view"), async (req, res) => {
  if (req.query.search !== undefined && typeof req.query.search !== "string") {
    return res.status(400).json({ error: "search must be a string" });
  }
  const search = (req.query.search ?? "").toString().trim();

  const brandId = parsePositiveIntegerQuery(req.query.brandId);
  if (brandId === null) {
    return res.status(400).json({ error: "brandId must be a positive integer" });
  }

  const categoryId = parsePositiveIntegerQuery(req.query.categoryId);
  if (categoryId === null) {
    return res
      .status(400)
      .json({ error: "categoryId must be a positive integer" });
  }

  const requestedPage = parsePositiveIntegerQuery(req.query.page);
  if (requestedPage === null) {
    return res.status(400).json({ error: "page must be a positive integer" });
  }
  const page = requestedPage ?? 1;

  const requestedPageSize = parsePositiveIntegerQuery(req.query.pageSize);
  if (requestedPageSize === null) {
    return res
      .status(400)
      .json({ error: "pageSize must be a positive integer" });
  }
  const pageSize = Math.min(100, requestedPageSize ?? 20);

  if (
    req.query.includeInactive !== undefined &&
    req.query.includeInactive !== "true" &&
    req.query.includeInactive !== "false"
  ) {
    return res
      .status(400)
      .json({ error: "includeInactive must be true or false" });
  }

  const where: Prisma.ProductWhereInput = {
    ...(req.query.includeInactive !== "true" && { isActive: true }),
    ...(brandId !== undefined ? { brandId } : {}),
    ...(categoryId !== undefined ? { categoryId } : {}),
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

productsRouter.get("/:id", requirePermission("catalogue.view"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    return res.status(400).json({ error: "Invalid product id" });
  }

  const product = await prisma.product.findUnique({
    where: { id },
    include: {
      brand: true,
      category: true,
      variants: { orderBy: { id: "asc" } },
    },
  });

  if (!product) {
    return res.status(404).json({ error: "Product not found" });
  }
  res.json(product);
});

// POST /api/products -> create a product together with its variants
productsRouter.post(
  "/",
  requirePermission("catalogue.manage"),
  validateBody(productCreateSchema),
  async (req, res) => {
  const { name, description, brandId, categoryId, variants } = req.body;

  if (
    variants.some(
      (variant: { purchasePrice?: number }) => variant.purchasePrice !== undefined,
    ) &&
    !req.user!.permissions.includes("costs.view")
  ) {
    return res.status(403).json({ error: "You do not have permission to set costs" });
  }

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
  },
);

// PATCH /api/products/:id -> change some fields of a product
productsRouter.patch("/:id", requirePermission("catalogue.manage"), async (req, res) => {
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
  if (data.isActive === false) {
    const withStock = await prisma.stockLevel.count({
      where: { variant: { productId: id }, quantity: { gt: 0 } },
    });
    if (withStock > 0) {
      return res
        .status(409)
        .json({ error: "Cannot deactivate a product that still has stock" });
    }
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

// DELETE /api/products/:id -> only for products that were never used
productsRouter.delete(
  "/:id",
  requirePermission("catalogue.manage"),
  async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ error: "Invalid product id" });
    }

    const product = await prisma.product.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!product) {
      return res.status(404).json({ error: "Product not found" });
    }

    const history = await prisma.stockMovement.count({
      where: { variant: { productId: id } },
    });
    if (history > 0) {
      return res.status(409).json({
        error:
          "This product has stock history, so it cannot be deleted. Deactivate it instead.",
      });
    }

    await prisma.$transaction([
      prisma.stockLevel.deleteMany({ where: { variant: { productId: id } } }),
      prisma.variantCost.deleteMany({ where: { variant: { productId: id } } }),
      prisma.productVariant.deleteMany({ where: { productId: id } }),
      prisma.product.delete({ where: { id } }),
    ]);

    res.status(204).send();
  },
);
