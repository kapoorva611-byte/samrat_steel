import { stockPage } from "./stockPage.js";
import { stockImports } from "./stockImports.routes.js";
import { Router } from "express";
import { prisma } from "../../db.js";
import { AppError } from "../../errors.js";
import { requireAnyPermission, requirePermission } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { assignedGodownIds, assertAssignedGodown, isStockAdmin, visibleGodownIds } from "./godownAccess.js";
import { adjustStock, decideStockRequest, dispatchTransfer, receiveStock, receiveTransfer, submitCustomerReturn, submitStockRequest, transferStock } from "./stock.service.js";
import {
  adjustmentSchema,
  customerReturnSchema,
  receiptSchema,
  stockAdditionRequestSchema,
  stockDiscrepancyRequestSchema,
  stockRequestDecisionSchema,
  transferDispatchSchema,
  transferSchema,
  transferReceiptSchema,
} from "./stock.schemas.js";

export const stockRouter = Router();
stockRouter.use("/imports", requirePermission("stock.manage"), stockImports);

function parsePositiveId(value: unknown, label: string) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new AppError(`Invalid ${label} id`);
  return id;
}

stockRouter.post(
  "/requests/additions",
  requirePermission("stock.request"),
  validateBody(stockAdditionRequestSchema),
  async (req, res) => {
    await assertAssignedGodown(req.user!, req.body.godownId);
    const result = await submitStockRequest({ ...req.body, type: "ADDITION", userId: req.user!.id });
    res.status(201).json(result);
  },
);

stockRouter.post(
  "/requests/discrepancies",
  requirePermission("stock.request"),
  validateBody(stockDiscrepancyRequestSchema),
  async (req, res) => {
    await assertAssignedGodown(req.user!, req.body.godownId);
    const result = await submitStockRequest({ ...req.body, type: "DISCREPANCY", userId: req.user!.id });
    res.status(201).json(result);
  },
);

stockRouter.post("/returns", requirePermission("returns.record"), validateBody(customerReturnSchema), async (req, res) => {
  let godownId = req.body.godownId;
  if (godownId === undefined) {
    if (isStockAdmin(req.user!)) throw new AppError("Choose the return location");
    const assigned = await assignedGodownIds(req.user!.id);
    if (assigned.length === 0) throw new AppError("You are not assigned to an active location", 403);
    if (assigned.length > 1) throw new AppError("Choose which assigned location received the return");
    godownId = assigned[0];
  }
  await assertAssignedGodown(req.user!, godownId);
  const result = await submitCustomerReturn({ ...req.body, godownId, userId: req.user!.id });
  res.status(201).json(result);
});

stockRouter.get("/requests", requireAnyPermission("stock.request", "stock.manage", "returns.record"), async (req, res) => {
  const requests = await prisma.stockRequest.findMany({
    where: isStockAdmin(req.user!) ? {} : { requestedById: req.user!.id },
    orderBy: { requestedAt: "desc" },
    include: {
      variant: { include: { product: true } },
      godown: true,
      requestedBy: { select: { id: true, name: true } },
      decidedBy: { select: { id: true, name: true } },
    },
  });
  res.json(requests);
});

stockRouter.post(
  "/requests/:id/decision",
  requirePermission("stock.manage"),
  validateBody(stockRequestDecisionSchema),
  async (req, res) => {
    const requestId = parsePositiveId(req.params.id, "request");
    const result = await decideStockRequest({ ...req.body, requestId, userId: req.user!.id });
    res.json(result);
  },
);

stockRouter.post(
  "/transfers/:id/dispatch",
  requirePermission("stock.transfer"),
  validateBody(transferDispatchSchema),
  async (req, res) => {
    const transferId = parsePositiveId(req.params.id, "transfer");
    const transfer = await prisma.stockTransfer.findUnique({ where: { id: transferId }, select: { fromGodownId: true } });
    if (!transfer) return res.status(404).json({ error: "Transfer not found" });
    await assertAssignedGodown(req.user!, transfer.fromGodownId);
    const result = await dispatchTransfer({ ...req.body, transferId, userId: req.user!.id });
    res.json(result);
  },
);

// POST /api/stock/receipts -> record stock arriving in a godown
stockRouter.post(
  "/receipts",
  requirePermission("stock.manage"),
  validateBody(receiptSchema),
  async (req, res) => {
    const requestId = req.get("Idempotency-Key");
    if (requestId !== undefined && !/^[a-z0-9-]{16,64}$/i.test(requestId)) throw new AppError("Invalid receipt reference");
    const result = await receiveStock({ ...req.body, userId: req.user!.id, ...(requestId && {requestId}) });
    res.status(201).json(result);
  },
);

// POST /api/stock/transfers -> move stock between godowns
stockRouter.post(
  "/transfers",
  requirePermission("stock.transfer"),
  validateBody(transferSchema),
  async (req, res) => {
    await assertAssignedGodown(req.user!, req.body.fromGodownId);
    const result = await transferStock({ ...req.body, userId: req.user!.id });
    res.status(201).json(result);
  },
);

stockRouter.get("/transfers", requireAnyPermission("stock.transfer", "stock.manage"), async (req, res) => {
  const assigned = isStockAdmin(req.user!) ? null : await visibleGodownIds(req.user!);
  const transfers = await prisma.stockTransfer.findMany({
    where: assigned === null
      ? {}
      : { OR: [{ requestedById: req.user!.id }, { toGodownId: { in: assigned } }, { fromGodownId: { in: assigned } }] },
    orderBy: { requestedAt: "desc" },
    include: {
      variant: { include: { product: true } },
      fromGodown: true,
      toGodown: true,
      requestedBy: { select: { id: true, name: true } },
      dispatchedBy: { select: { id: true, name: true } },
      receipts: { orderBy: { receivedAt: "asc" }, include: { receivedBy: { select: { id: true, name: true } } } },
    },
  });
  res.json(transfers);
});

stockRouter.post(
  "/transfers/:id/receipts",
  requirePermission("stock.transfer"),
  validateBody(transferReceiptSchema),
  async (req, res) => {
    const transferId = parsePositiveId(req.params.id, "transfer");
    const transfer = await prisma.stockTransfer.findUnique({ where: { id: transferId }, select: { toGodownId: true } });
    if (!transfer) return res.status(404).json({ error: "Transfer not found" });
    await assertAssignedGodown(req.user!, transfer.toGodownId);
    const fullTransfer = await prisma.stockTransfer.findUnique({ where: { id: transferId }, select: { requestedById: true, dispatchedById: true } });
    if (!isStockAdmin(req.user!) && (fullTransfer?.requestedById === req.user!.id || fullTransfer?.dispatchedById === req.user!.id)) {
      return res.status(403).json({ error: "The manager who initiated a transfer cannot confirm its receipt" });
    }
    const result = await receiveTransfer({ ...req.body, transferId, userId: req.user!.id });
    res.json(result);
  },
);

// POST /api/stock/adjustments -> damage or count correction
stockRouter.post(
  "/adjustments",
  requirePermission("stock.manage"),
  validateBody(adjustmentSchema),
  async (req, res) => {
    const result = await adjustStock({ ...req.body, userId: req.user!.id });
    res.status(201).json(result);
  },
);

// GET /api/stock/levels -> current stock, per variant per godown
stockRouter.get("/levels", requirePermission("stock.view"), async (req, res) => {
  const allowed = await visibleGodownIds(req.user!);
  const levels = await prisma.stockLevel.findMany({
    where: allowed === null ? {} : { godownId: { in: allowed } },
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
  async (req, res) => {
  const allowed = await visibleGodownIds(req.user!);
  const movements = await prisma.stockMovement.findMany({
    where: allowed === null ? {} : { godownId: { in: allowed } },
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

  const allowed = await visibleGodownIds(req.user!);
  if (allowed !== null) {
    variant.stockLevels = variant.stockLevels.filter((level) => allowed.includes(level.godownId));
  }

  const godowns = await prisma.godown.findMany({
    where: { isActive: true, ...(allowed !== null ? { id: { in: allowed } } : {}) },
    orderBy: { name: "asc" },
  });

  const history=req.query.counts==="true"?await prisma.stockMovement.groupBy({
    where:{variantId,godownId:{in:godowns.map(g=>g.id)}},by:["godownId"], _max: { createdAt: true }
  }):[];
  const perGodown = godowns.map((g) => ({
    godownId: g.id,
    godown: g.name,
    ...(req.query.counts==="true"&&{
      counted:history.some(h=>h.godownId===g.id)||variant.stockLevels.some(l=>l.godownId===g.id && (l.quantity>0||l.countedAt)),
      lastMovement: history.find(h=>h.godownId===g.id)?._max.createdAt ?? null,
      countedAt: variant.stockLevels.find(l=>l.godownId===g.id)?.countedAt ?? null,
    }),
    quantity: variant.stockLevels.filter(l=>l.godownId===g.id).reduce((n,l)=>n+l.quantity-l.reserved,0),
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

  const allowedGodownIds = await visibleGodownIds(req.user!);
  if (godownFilterId !== undefined && allowedGodownIds !== null && !allowedGodownIds.includes(godownFilterId)) {
    return res.status(403).json({ error: "You are not assigned to this godown" });
  }

  const page = toId(req.query.page) ?? (req.query.page === undefined ? 1 : 0);
  const pageSize = toId(req.query.pageSize) ?? (req.query.pageSize === undefined ? 40 : 0);
  const status = req.query.status ?? "";
  if (!page || page > 1000000 || !pageSize || pageSize > 100 || search.length > 150 ||
      typeof status !== "string" || !["", "in", "out", "low", "uncounted"].includes(status))
    throw new AppError("Check the search, availability and page size (1–100).");
  const locations = godownFilterId ? [godownFilterId] : allowedGodownIds;
  const result = await prisma.$transaction(async (db) => {
    const { ids, recorded: countedLocations, ...totals } = await stockPage(db, {
      locations, search, brandId: brandFilterId, categoryId: categoryFilterId, status, inStockOnly, page, pageSize,
    });
    const products = await db.product.findMany({
      where: { id: { in: ids } },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: {
        id: true, name: true, modelCode: true, series: true, dimensions: true, brandId: true,
        brand: { select: { name: true } }, category: { select: { name: true } },
        images: {
          orderBy: { position: "asc" },
          where:{approvalStatus:"APPROVED"}, select: { id: true, variantId: true, kind:true,isPrimary: true, position: true },
        },
        variants: {
          where: { isActive: true },
          orderBy: { id: "asc" },
          select: {
            id: true, sku: true, colour: true, colourCode: true, swatchHex: true, size: true, reorderLevel: true,
            stockLevels: {
              ...(godownFilterId !== undefined || allowedGodownIds !== null
                ? { where: { godownId: godownFilterId !== undefined ? godownFilterId : { in: allowedGodownIds ?? [] } } }
                : {}),
              select: { godownId: true, quantity: true, reserved:true, countedAt: true, godown: { select: { name: true } } },
            },
          },
        },
      },
    });

    const recorded = new Set(countedLocations);
    const samples = req.user!.permissions.includes("catalogue.view") ? await db.brandColour.findMany({
      where: {
        brandId: { in: [...new Set(products.map((p) => p.brandId))] },
        code: { in: [...new Set(products.flatMap((p) => p.variants.map((v) => v.colourCode ?? "")))] },
        swatchImage: { reviewStatus: "APPROVED", rightsStatus: "VERIFIED" },
      },
      select: { id: true, code: true, name: true, brandId: true },
    }) : [];
    const library = new Map(samples.map((sample) => [sample.brandId + "/" + sample.code, sample]));
    const items = products.map((product) => {
      const variants = product.variants.map((variant) => {
        const sample = variant.colourCode && library.get(product.brandId + "/" + variant.colourCode);
        return {
        ...(sample && (!variant.colour || variant.colour === sample.name) && {
          librarySampleId: sample.id, libraryName: sample.name,
        }),
        variantId: variant.id,
        sku: variant.sku,
        colour: variant.colour,
        colourCode: variant.colourCode,
        swatchHex: variant.swatchHex,
        size: variant.size,
        counted: variant.stockLevels.some(l => l.quantity > 0 || l.countedAt || recorded.has(variant.id + "/" + l.godownId)),
        reorderLevel: variant.reorderLevel,
        totalUnits: variant.stockLevels.reduce((sum, level) => sum + level.quantity, 0),
        godowns: variant.stockLevels
          .filter(level => level.quantity > 0 || level.countedAt || recorded.has(variant.id + "/" + level.godownId))
          .map((level) => ({
            godownId: level.godownId,
            godown: level.godown.name,
            quantity: level.quantity, reserved:level.reserved,
          })),
        };
      });

      return {
        brandId: product.brandId,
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

    return { ...totals, items, page, pageSize };
  }, { isolationLevel: "RepeatableRead" });
  res.json(result);
});
