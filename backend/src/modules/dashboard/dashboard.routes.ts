import { Router } from "express";
import { prisma } from "../../db.js";
import { requirePermission } from "../../middleware/auth.js";

export const dashboardRouter = Router();

// GET /api/dashboard/summary
dashboardRouter.get("/summary", requirePermission("dashboard.view"), async (_req, res) => {
  const [
    productCount,
    variantCount,
    godowns,
    unitsByGodown,
    totalsByVariant,
    watchedVariants,
    recentMovements,
  ] = await Promise.all([
    prisma.product.count({ where: { isActive: true } }),
    prisma.productVariant.count({ where: { isActive: true } }),
    prisma.godown.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
    }),
    prisma.stockLevel.groupBy({ by: ["godownId"], _sum: { quantity: true } }),
    prisma.stockLevel.groupBy({ by: ["variantId"], _sum: { quantity: true } }),
    prisma.productVariant.findMany({
      where: { isActive: true, reorderLevel: { gt: 0 } },
      include: { product: true },
    }),
    prisma.stockMovement.findMany({
      orderBy: { createdAt: "desc" },
      take: 10,
      include: {
        godown: true,
        createdBy: { select: { id: true, name: true } },
        variant: { include: { product: true } },
      },
    }),
  ]);

  const stockByGodown = godowns.map((godown) => ({
    godownId: godown.id,
    godown: godown.name,
    units:
      unitsByGodown.find((units) => units.godownId === godown.id)?._sum
        .quantity ?? 0,
  }));

  const totalUnits = totalsByVariant.reduce(
    (sum, total) => sum + (total._sum.quantity ?? 0),
    0,
  );

  const lowStock = watchedVariants
    .map((variant) => ({
      variantId: variant.id,
      sku: variant.sku,
      product: variant.product.name,
      colour: variant.colour,
      size: variant.size,
      reorderLevel: variant.reorderLevel,
      total:
        totalsByVariant.find((total) => total.variantId === variant.id)?._sum
          .quantity ?? 0,
    }))
    .filter((variant) => variant.total < variant.reorderLevel)
    .sort((a, b) => a.total - b.total);

  res.json({
    productCount,
    variantCount,
    totalUnits,
    stockByGodown,
    lowStock,
    recentMovements: recentMovements.map((movement) => ({
      id: movement.id,
      createdAt: movement.createdAt,
      reason: movement.reason,
      quantityChange: movement.quantityChange,
      godown: movement.godown.name,
      product: movement.variant.product.name,
      sku: movement.variant.sku,
      note: movement.note,
      createdBy: movement.createdBy,
    })),
  });
});
