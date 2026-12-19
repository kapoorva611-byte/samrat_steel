import { Router } from "express";
import { prisma } from "../../db.js";
import { Prisma } from "../../generated/prisma/client.js";
import { AppError } from "../../errors.js";
import { validateBody } from "../../middleware/validate.js";
import { requirePermission } from "../../middleware/auth.js";
import { removeImage } from "../../storage/imageStorage.js";
import { addVariantsSchema, createProductSchema } from "./product.schemas.js";

export const productsRouter = Router();

type VariantInput = {
  sku?: string;
  colour?: string;
  size?: string;
  listPrice?: string;
  purchasePrice?: string;
  reorderLevel?: number;
};

const optionKey = (variant: { colour?: string | null; size?: string | null }) =>
  `${(variant.colour ?? "").trim().toLowerCase()}|${(variant.size ?? "").trim().toLowerCase()}`;

function assertDistinctOptions(
  incoming: VariantInput[],
  existing: { colour: string | null; size: string | null }[] = [],
) {
  const seen = new Set(existing.map(optionKey));
  for (const variant of incoming) {
    const key = optionKey(variant);
    if (seen.has(key)) {
      throw new AppError(
        `Two variants would have the same colour and size (${variant.colour ?? "no colour"}, ${variant.size ?? "no size"})`,
      );
    }
    seen.add(key);
  }
}

async function assertSkusFree(incoming: VariantInput[]) {
  const skus = incoming
    .map((variant) => variant.sku)
    .filter((sku): sku is string => Boolean(sku));
  if (new Set(skus.map((sku) => sku.toLowerCase())).size !== skus.length) {
    throw new AppError("The same SKU is used twice in this request");
  }
  if (skus.length === 0) return;

  const taken = await prisma.productVariant.findFirst({
    where: {
      OR: skus.map((sku) => ({ sku: { equals: sku, mode: "insensitive" } })),
    },
    select: { sku: true },
  });
  if (taken) throw new AppError(`SKU ${taken.sku} is already used`, 409);
}

function assertCanEnterCosts(permissions: string[], incoming: VariantInput[]) {
  if (
    incoming.some((variant) => variant.purchasePrice !== undefined) &&
    !permissions.includes("costs.view")
  ) {
    throw new AppError("You are not allowed to enter purchase prices", 403);
  }
}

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
      include: {
        brand: true,
        category: true,
        variants: true,
        images: {
          orderBy: { position: "asc" },
          select: { id: true, variantId: true, isPrimary: true, position: true },
        },
      },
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
      images: {
        orderBy: { position: "asc" },
        select: { id: true, variantId: true, isPrimary: true, position: true },
      },
    },
  });

  if (!product) {
    return res.status(404).json({ error: "Product not found" });
  }
  res.json(product);
});

// POST /api/products -> create product and variants together
productsRouter.post(
  "/",
  requirePermission("catalogue.manage"),
  validateBody(createProductSchema),
  async (req, res) => {
    const { name, description, brandId, categoryId, variants } = req.body as {
      name: string;
      description?: string;
      brandId: number;
      categoryId: number;
      variants: VariantInput[];
    };

    assertCanEnterCosts(req.user!.permissions, variants);
    assertDistinctOptions(variants);
    await assertSkusFree(variants);

    const duplicate = await prisma.product.findFirst({
      where: {
        brandId,
        categoryId,
        name: { equals: name, mode: "insensitive" },
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new AppError(
        "This brand already has a product with this name in this category. Find it in Products and add variants to it instead.",
        409,
      );
    }

    const created = await prisma.$transaction(async (tx) => {
      const product = await tx.product.create({
        data: {
          name,
          brandId,
          categoryId,
          ...(description !== undefined ? { description } : {}),
        },
      });

      for (const [index, variant] of variants.entries()) {
        await tx.productVariant.create({
          data: {
            productId: product.id,
            sku: variant.sku ?? `SS-${product.id}-${index + 1}`,
            ...(variant.colour !== undefined ? { colour: variant.colour } : {}),
            ...(variant.size !== undefined ? { size: variant.size } : {}),
            listPrice: variant.listPrice ?? null,
            ...(variant.reorderLevel !== undefined
              ? { reorderLevel: variant.reorderLevel }
              : {}),
            ...(variant.purchasePrice !== undefined
              ? { cost: { create: { purchasePrice: variant.purchasePrice } } }
              : {}),
          },
        });
      }

      return tx.product.findUniqueOrThrow({
        where: { id: product.id },
        include: {
          brand: true,
          category: true,
          variants: { orderBy: { id: "asc" } },
        },
      });
    });

    res.status(201).json(created);
  },
);

// POST /api/products/:id/variants -> add variants to an existing product
productsRouter.post(
  "/:id/variants",
  requirePermission("catalogue.manage"),
  validateBody(addVariantsSchema),
  async (req, res) => {
    const productId = Number(req.params.id);
    if (!Number.isSafeInteger(productId) || productId <= 0) {
      throw new AppError("Invalid product id");
    }

    const { variants } = req.body as { variants: VariantInput[] };
    assertCanEnterCosts(req.user!.permissions, variants);

    const product = await prisma.product.findUnique({
      where: { id: productId },
      include: { variants: true },
    });
    if (!product) throw new AppError("Product not found", 404);

    assertDistinctOptions(variants, product.variants);
    await assertSkusFree(variants);
    const start = product.variants.length;

    await prisma.$transaction(async (tx) => {
      for (const [index, variant] of variants.entries()) {
        await tx.productVariant.create({
          data: {
            productId,
            sku: variant.sku ?? `SS-${productId}-${start + index + 1}`,
            ...(variant.colour !== undefined ? { colour: variant.colour } : {}),
            ...(variant.size !== undefined ? { size: variant.size } : {}),
            listPrice: variant.listPrice ?? null,
            ...(variant.reorderLevel !== undefined
              ? { reorderLevel: variant.reorderLevel }
              : {}),
            ...(variant.purchasePrice !== undefined
              ? { cost: { create: { purchasePrice: variant.purchasePrice } } }
              : {}),
          },
        });
      }
    });

    const updated = await prisma.product.findUniqueOrThrow({
      where: { id: productId },
      include: {
        brand: true,
        category: true,
        variants: { orderBy: { id: "asc" } },
      },
    });
    res.status(201).json(updated);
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

    const photos = await prisma.productImage.findMany({
      where: { productId: id },
      select: { fileKey: true },
    });

    await prisma.$transaction([
      prisma.stockLevel.deleteMany({ where: { variant: { productId: id } } }),
      prisma.variantCost.deleteMany({ where: { variant: { productId: id } } }),
      prisma.productVariant.deleteMany({ where: { productId: id } }),
      prisma.product.delete({ where: { id } }),
    ]);

    await Promise.all(photos.map((photo) => removeImage(photo.fileKey)));

    res.status(204).send();
  },
);
