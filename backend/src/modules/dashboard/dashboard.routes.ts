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
    stockByCategory,
    lowStock,
    recentMovements,
  ] = await Promise.all([
    prisma.product.count({ where: { isActive: true } }),
    prisma.productVariant.count({ where: { isActive: true } }),
    prisma.godown.findMany({
      where: { isActive: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.stockLevel.groupBy({ by: ["godownId"], _sum: { quantity: true } }),
    prisma.$queryRaw`
      SELECT c.id AS "categoryId", c.name AS category, coalesce(sum(l.quantity),0)::float8 AS units
      FROM categories c
      LEFT JOIN products p ON p."categoryId" = c.id AND p."isActive"
      LEFT JOIN product_variants v ON v."productId" = p.id AND v."isActive"
      LEFT JOIN stock_levels l ON l."variantId" = v.id
      GROUP BY c.id ORDER BY c.name`,
    prisma.$queryRaw`
      SELECT v.id AS "variantId", v.sku, p.name AS product, v.colour, v.size, v."reorderLevel",
        coalesce(sum(l.quantity),0)::float8 AS total
      FROM product_variants v JOIN products p ON v."productId" = p.id
      LEFT JOIN stock_levels l ON l."variantId" = v.id
      WHERE v."isActive" AND v."reorderLevel" > 0
      GROUP BY v.id, p.name HAVING coalesce(sum(l.quantity),0) < v."reorderLevel"
      ORDER BY total, v.id`,
    prisma.stockMovement.findMany({
      orderBy: { createdAt: "desc" },
      take: 10,
      include: {
        godown: { select: { name: true } },
        createdBy: { select: { id: true, name: true } },
        variant: { select: { sku: true, product: { select: { name: true } } } },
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

  const totalUnits = unitsByGodown.reduce((sum, group) => sum + (group._sum.quantity ?? 0), 0);

  res.json({
    productCount,
    variantCount,
    totalUnits,
    stockByGodown,
    stockByCategory,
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
