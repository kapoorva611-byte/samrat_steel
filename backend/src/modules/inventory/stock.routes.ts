import { Router } from "express";
import { prisma } from "../../db.js";
import { requirePermission } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { adjustStock, receiveStock, transferStock } from "./stock.service.js";
import {
  adjustmentSchema,
  receiptSchema,
  transferSchema,
} from "./stock.schemas.js";

export const stockRouter = Router();

// POST /api/stock/receipts -> record stock arriving in a godown
stockRouter.post(
  "/receipts",
  requirePermission("stock.receive"),
  validateBody(receiptSchema),
  async (req, res) => {
    const result = await receiveStock({ ...req.body, userId: req.user!.id });
    res.status(201).json(result);
  },
);

// POST /api/stock/transfers -> move stock between godowns
stockRouter.post(
  "/transfers",
  requirePermission("stock.transfer"),
  validateBody(transferSchema),
  async (req, res) => {
    const result = await transferStock({ ...req.body, userId: req.user!.id });
    res.status(201).json(result);
  },
);

// POST /api/stock/adjustments -> damage or count correction
stockRouter.post(
  "/adjustments",
  requirePermission("stock.adjust"),
  validateBody(adjustmentSchema),
  async (req, res) => {
    const result = await adjustStock({ ...req.body, userId: req.user!.id });
    res.status(201).json(result);
  },
);

// GET /api/stock/levels -> current stock, per variant per godown
stockRouter.get("/levels", requirePermission("stock.view"), async (_req, res) => {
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
stockRouter.get(
  "/movements",
  requirePermission("stock.view"),
  async (_req, res) => {
  const movements = await prisma.stockMovement.findMany({
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      godown: true,
      variant: { include: { product: true } },
      createdBy: { select: { id: true, name: true } },
    },
  });
  res.json(movements);
  },
);

// GET /api/stock/availability/:variantId -> stock of one variant in every godown
stockRouter.get(
  "/availability/:variantId",
  requirePermission("stock.view"),
  async (req, res) => {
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
  },
);

// GET /api/stock/summary -> stock grouped by product model, with filters
stockRouter.get("/summary", requirePermission("stock.view"), async (req, res) => {
  const toId = (value: unknown): number | undefined | null => {
    if (value === undefined || value === "") return undefined;
    if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return null;
    const id = Number(value);
    return Number.isSafeInteger(id) ? id : null;
  };

  const categoryId = toId(req.query.categoryId);
  const brandId = toId(req.query.brandId);
  const godownId = toId(req.query.godownId);
  if (categoryId === null || brandId === null || godownId === null) {
    return res.status(400).json({ error: "Filters must be positive whole numbers" });
  }
  if (
    req.query.inStockOnly !== undefined &&
    req.query.inStockOnly !== "true" &&
    req.query.inStockOnly !== "false"
  ) {
    return res.status(400).json({ error: "inStockOnly must be true or false" });
  }
  if (req.query.search !== undefined && typeof req.query.search !== "string") {
    return res.status(400).json({ error: "search must be a string" });
  }

  const search = (req.query.search ?? "").trim();
  const inStockOnly = req.query.inStockOnly === "true";
  const categoryFilterId = categoryId ?? undefined;
  const brandFilterId = brandId ?? undefined;
  const godownFilterId = godownId ?? undefined;

  const products = await prisma.product.findMany({
    where: {
      isActive: true,
      ...(categoryFilterId !== undefined ? { categoryId: categoryFilterId } : {}),
      ...(brandFilterId !== undefined ? { brandId: brandFilterId } : {}),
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
    },
    orderBy: { name: "asc" },
    include: {
      brand: true,
      category: true,
      images: {
        orderBy: { position: "asc" },
        select: { id: true, variantId: true, isPrimary: true, position: true },
      },
      variants: {
        where: { isActive: true },
        orderBy: { id: "asc" },
        include: {
          stockLevels: {
            ...(godownFilterId !== undefined
              ? { where: { godownId: godownFilterId } }
              : {}),
            include: { godown: true },
          },
        },
      },
    },
  });

  const items = products.map((product) => {
    const variants = product.variants.map((variant) => ({
      variantId: variant.id,
      sku: variant.sku,
      colour: variant.colour,
      colourCode: variant.colourCode,
      swatchHex: variant.swatchHex,
      size: variant.size,
      totalUnits: variant.stockLevels.reduce((sum, level) => sum + level.quantity, 0),
      godowns: variant.stockLevels
        .filter((level) => level.quantity > 0)
        .map((level) => ({
          godownId: level.godownId,
          godown: level.godown.name,
          quantity: level.quantity,
        })),
    }));

    return {
      productId: product.id,
      name: product.name,
      modelCode: product.modelCode,
      series: product.series,
      dimensions: product.dimensions,
      brand: product.brand.name,
      category: product.category.name,
      images: product.images,
      totalUnits: variants.reduce((sum, variant) => sum + variant.totalUnits, 0),
      variants,
    };
  });

  const visible = inStockOnly ? items.filter((item) => item.totalUnits > 0) : items;
  res.json({
    totalUnits: visible.reduce((sum, item) => sum + item.totalUnits, 0),
    productCount: visible.length,
    variantCount: visible.reduce((sum, item) => sum + item.variants.length, 0),
    items: visible,
  });
});
