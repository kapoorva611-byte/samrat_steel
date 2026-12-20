import { Router } from "express";
import { prisma } from "../../db.js";
import { Prisma } from "../../generated/prisma/client.js";
import { AppError } from "../../errors.js";
import { requirePermission } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { removeImage } from "../../storage/imageStorage.js";
import {
  addVariantsSchema,
  createProductSchema,
  updateProductSchema,
  type VariantInput,
} from "./product.schemas.js";

export const productsRouter = Router();

const imageRefs = {
  orderBy: { position: "asc" as const },
  select: { id: true, variantId: true, kind: true, isPrimary: true, position: true },
};

// ---------- helpers ----------

// Two variants of one product may not share the same colour (code or name) and size
const optionKey = (v: { colourCode?: string | null | undefined; colour?: string | null | undefined; size?: string | null | undefined }) =>
  `${(v.colourCode ?? v.colour ?? "").trim().toLowerCase()}|${(v.size ?? "").trim().toLowerCase()}`;

export function assertDistinctOptions(
  incoming: { colourCode?: string | null | undefined; colour?: string | null | undefined; size?: string | null | undefined }[],
  existing: { colourCode: string | null; colour: string | null; size: string | null }[] = []
) {
  const seen = new Set(existing.map(optionKey));
  for (const v of incoming) {
    const key = optionKey(v);
    if (seen.has(key)) {
      throw new AppError(
        `Two variants would have the same colour and size (${v.colourCode ?? v.colour ?? "no colour"}, ${v.size ?? "no size"})`
      );
    }
    seen.add(key);
  }
}

async function assertSkusFree(incoming: VariantInput[]) {
  const skus = incoming.map((v) => v.sku).filter((s): s is string => Boolean(s));
  if (new Set(skus).size !== skus.length) throw new AppError("The same SKU is used twice in this request");
  if (skus.length === 0) return;
  const taken = await prisma.productVariant.findFirst({
    where: { OR: skus.map((sku) => ({ sku: { equals: sku, mode: "insensitive" } })) },
    select: { sku: true },
  });
  if (taken) throw new AppError(`SKU ${taken.sku} is already used`, 409);
}

function assertCanEnterCosts(permissions: string[], incoming: VariantInput[]) {
  if (incoming.some((v) => v.purchasePrice !== undefined) && !permissions.includes("costs.view")) {
    throw new AppError("You are not allowed to enter purchase prices", 403);
  }
}

async function assertProductIsNew(brandId: number, categoryId: number, name: string, modelCode?: string | null, exceptId?: number) {
  const notThis = exceptId ? { id: { not: exceptId } } : {};
  const sameName = await prisma.product.findFirst({
    where: { brandId, categoryId, name: { equals: name, mode: "insensitive" }, ...notThis },
    select: { id: true },
  });
  if (sameName) {
    throw new AppError(
      "This brand already has a product with this name in this category. Find it in Products and add variants to it instead.",
      409
    );
  }
  if (modelCode) {
    const sameCode = await prisma.product.findFirst({
      where: { brandId, modelCode: { equals: modelCode, mode: "insensitive" }, ...notThis },
      select: { name: true },
    });
    if (sameCode) throw new AppError(`This brand already has a model with code ${modelCode} (${sameCode.name})`, 409);
  }
}

function parseId(value: unknown) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new AppError("Invalid product id");
  return id;
}

function parsePositiveIntegerQuery(value: unknown): number | undefined | null {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

// Writes one variant, and optionally remembers its colour in the brand's palette
async function createVariant(
  tx: Prisma.TransactionClient,
  productId: number,
  brandId: number,
  sku: string,
  v: VariantInput
) {
  await tx.productVariant.create({
    data: {
      productId,
      sku,
      ...(v.colour !== undefined && { colour: v.colour }),
      ...(v.colourCode !== undefined && { colourCode: v.colourCode }),
      ...(v.swatchHex !== undefined && { swatchHex: v.swatchHex }),
      ...(v.size !== undefined && { size: v.size }),
      ...(v.dimensions !== undefined && { dimensions: v.dimensions }),
      ...(v.specifications !== undefined && { specifications: v.specifications }),
      ...(v.listPrice !== undefined && { listPrice: v.listPrice }),
      ...(v.reorderLevel !== undefined && { reorderLevel: v.reorderLevel }),
      ...(v.purchasePrice !== undefined && { cost: { create: { purchasePrice: v.purchasePrice } } }),
    },
  });

  if (v.rememberColour && v.colourCode) {
    await tx.brandColour.upsert({
      where: { brandId_code: { brandId, code: v.colourCode } },
      update: {
        ...(v.colour !== undefined && { name: v.colour }),
        ...(v.swatchHex !== undefined && { swatchHex: v.swatchHex }),
      },
      create: {
        brandId,
        code: v.colourCode,
        ...(v.colour !== undefined && { name: v.colour }),
        ...(v.swatchHex !== undefined && { swatchHex: v.swatchHex }),
        sourceNote: "Entered by staff",
      },
    });
  }
}

// ---------- routes ----------

productsRouter.get("/", requirePermission("catalogue.view"), async (req, res) => {
  if (req.query.search !== undefined && typeof req.query.search !== "string") {
    return res.status(400).json({ error: "search must be a string" });
  }
  const search = (req.query.search ?? "").trim();
  for (const key of ["modelCode", "colour"] as const) {
    if (req.query[key] !== undefined && typeof req.query[key] !== "string") {
      return res.status(400).json({ error: `${key} must be a string` });
    }
  }
  const modelCode = String(req.query.modelCode ?? "").trim();
  const colour = String(req.query.colour ?? "").trim();
  const brandId = parsePositiveIntegerQuery(req.query.brandId);
  const categoryId = parsePositiveIntegerQuery(req.query.categoryId);
  const requestedPage = parsePositiveIntegerQuery(req.query.page);
  const requestedPageSize = parsePositiveIntegerQuery(req.query.pageSize);
  if (brandId === null) return res.status(400).json({ error: "brandId must be a positive integer" });
  if (categoryId === null) return res.status(400).json({ error: "categoryId must be a positive integer" });
  if (requestedPage === null) return res.status(400).json({ error: "page must be a positive integer" });
  if (requestedPageSize === null) return res.status(400).json({ error: "pageSize must be a positive integer" });
  if (
    req.query.includeInactive !== undefined &&
    req.query.includeInactive !== "true" &&
    req.query.includeInactive !== "false"
  ) {
    return res.status(400).json({ error: "includeInactive must be true or false" });
  }
  const page = requestedPage ?? 1;
  const pageSize = Math.min(100, requestedPageSize ?? 20);

  const contains = { contains: search, mode: "insensitive" as const };
  const where: Prisma.ProductWhereInput = {
    ...(req.query.includeInactive !== "true" && { isActive: true }),
    ...(brandId !== undefined ? { brandId } : {}),
    ...(categoryId !== undefined ? { categoryId } : {}),
    ...(modelCode && { modelCode: { contains: modelCode, mode: "insensitive" as const } }),
    ...(colour && {
      variants: {
        some: {
          OR: [
            { colour: { contains: colour, mode: "insensitive" as const } },
            { colourCode: { contains: colour, mode: "insensitive" as const } },
          ],
        },
      },
    }),
    ...(search && {
      OR: [
        { name: contains },
        { modelCode: contains },
        { series: contains },
        { brand: { name: contains } },
        { variants: { some: { OR: [{ sku: contains }, { colourCode: contains }, { colour: contains }] } } },
      ],
    }),
  };

  const [items, total] = await Promise.all([
    prisma.product.findMany({
      where,
      include: { brand: true, category: true, variants: { orderBy: { id: "asc" } }, images: imageRefs },
      orderBy: { name: "asc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.product.count({ where }),
  ]);
  res.json({ items, total, page, pageSize });
});

productsRouter.get("/:id", requirePermission("catalogue.view"), async (req, res) => {
  const id = parseId(req.params.id);
  const product = await prisma.product.findUnique({
    where: { id },
    include: { brand: true, category: true, variants: { orderBy: { id: "asc" } }, images: imageRefs },
  });
  if (!product) throw new AppError("Product not found", 404);
  res.json(product);
});

productsRouter.post("/", requirePermission("catalogue.manage"), validateBody(createProductSchema), async (req, res) => {
  const { name, description, brandId, categoryId, modelCode, series, dimensions, specifications, variants } =
    req.body as ReturnType<typeof createProductSchema.parse>;

  assertCanEnterCosts(req.user!.permissions, variants);
  assertDistinctOptions(variants);
  await assertSkusFree(variants);
  await assertProductIsNew(brandId, categoryId, name, modelCode);

  const created = await prisma.$transaction(async (tx) => {
    const product = await tx.product.create({
      data: {
        name,
        brandId,
        categoryId,
        ...(description !== undefined && { description }),
        ...(modelCode !== undefined && { modelCode }),
        ...(series !== undefined && { series }),
        ...(dimensions !== undefined && { dimensions }),
        ...(specifications !== undefined && { specifications }),
      },
    });
    for (let i = 0; i < variants.length; i++) {
      const variant = variants[i]!;
      await createVariant(tx, product.id, brandId, variant.sku ?? `SS-${product.id}-${i + 1}`, variant);
    }
    return tx.product.findUniqueOrThrow({
      where: { id: product.id },
      include: { brand: true, category: true, variants: { orderBy: { id: "asc" } } },
    });
  });

  res.status(201).json(created);
});

productsRouter.post("/:id/variants", requirePermission("catalogue.manage"), validateBody(addVariantsSchema), async (req, res) => {
  const productId = parseId(req.params.id);
  const { variants } = req.body as ReturnType<typeof addVariantsSchema.parse>;
  assertCanEnterCosts(req.user!.permissions, variants);

  const product = await prisma.product.findUnique({ where: { id: productId }, include: { variants: true } });
  if (!product) throw new AppError("Product not found", 404);

  assertDistinctOptions(variants, product.variants);
  await assertSkusFree(variants);

  const start = product.variants.length;
  await prisma.$transaction(async (tx) => {
    for (let i = 0; i < variants.length; i++) {
      const variant = variants[i]!;
      await createVariant(tx, productId, product.brandId, variant.sku ?? `SS-${productId}-${start + i + 1}`, variant);
    }
  });

  res.status(201).json(
    await prisma.product.findUniqueOrThrow({
      where: { id: productId },
      include: { brand: true, category: true, variants: { orderBy: { id: "asc" } } },
    })
  );
});

productsRouter.patch("/:id", requirePermission("catalogue.manage"), validateBody(updateProductSchema), async (req, res) => {
  const id = parseId(req.params.id);
  const b = req.body as ReturnType<typeof updateProductSchema.parse>;
  if (Object.keys(b).length === 0) throw new AppError("Nothing to update");

  const current = await prisma.product.findUnique({ where: { id } });
  if (!current) throw new AppError("Product not found", 404);

  const identityChanged =
    b.name !== undefined || b.brandId !== undefined || b.categoryId !== undefined || b.modelCode !== undefined;
  if (identityChanged) {
    await assertProductIsNew(
      b.brandId ?? current.brandId,
      b.categoryId ?? current.categoryId,
      b.name ?? current.name,
      b.modelCode === undefined ? current.modelCode : b.modelCode,
      id
    );
  }

  if (b.isActive === false) {
    const withStock = await prisma.stockLevel.count({ where: { variant: { productId: id }, quantity: { gt: 0 } } });
    if (withStock > 0) throw new AppError("Cannot deactivate a product that still has stock", 409);
  }

  const product = await prisma.product.update({
    where: { id },
    data: {
      ...(b.name !== undefined && { name: b.name }),
      ...(b.description !== undefined && { description: b.description }),
      ...(b.brandId !== undefined && { brandId: b.brandId }),
      ...(b.categoryId !== undefined && { categoryId: b.categoryId }),
      ...(b.modelCode !== undefined && { modelCode: b.modelCode }),
      ...(b.series !== undefined && { series: b.series }),
      ...(b.dimensions !== undefined && { dimensions: b.dimensions ?? Prisma.DbNull }),
      ...(b.specifications !== undefined && { specifications: b.specifications ?? Prisma.DbNull }),
      ...(b.isActive !== undefined && { isActive: b.isActive }),
      ...(b.isPublished !== undefined && { isPublished: b.isPublished }),
    },
    include: { brand: true, category: true, variants: { orderBy: { id: "asc" } } },
  });
  res.json(product);
});

productsRouter.delete("/:id", requirePermission("catalogue.manage"), async (req, res) => {
  const id = parseId(req.params.id);
  const product = await prisma.product.findUnique({ where: { id }, select: { id: true } });
  if (!product) throw new AppError("Product not found", 404);

  const history = await prisma.stockMovement.count({ where: { variant: { productId: id } } });
  if (history > 0) {
    throw new AppError("This product has stock history, so it cannot be deleted. Deactivate it instead.", 409);
  }

  const photos = await prisma.productImage.findMany({ where: { productId: id }, select: { fileKey: true } });

  await prisma.$transaction([
    prisma.stockLevel.deleteMany({ where: { variant: { productId: id } } }),
    prisma.variantCost.deleteMany({ where: { variant: { productId: id } } }),
    prisma.productVariant.deleteMany({ where: { productId: id } }),
    prisma.product.delete({ where: { id } }),
  ]);

  await Promise.all(photos.map((p) => removeImage(p.fileKey)));
  res.status(204).send();
});
