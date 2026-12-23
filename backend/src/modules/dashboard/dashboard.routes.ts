import { reportsRouter } from "./reports.routes.js";
import { Router } from "express";
import { z } from "zod";
import { Prisma } from "../../generated/prisma/client.js";
import { visibleGodownIds } from "../inventory/godownAccess.js";
import { prisma } from "../../db.js";
import { requirePermission } from "../../middleware/auth.js";

export const dashboardRouter = Router();
dashboardRouter.use(reportsRouter);

// GET /api/dashboard/summary
dashboardRouter.get("/summary", requirePermission("dashboard.view"), async (req, res) => {
  const scope = await visibleGodownIds(req.user!);
  const restrict = scope === null ? Prisma.empty : Prisma.sql`AND l."godownId" = ANY(${scope}::int[])`;
  const where = scope === null ? {} : { godownId: { in:scope } };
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
      where: { isActive: true, ...(scope && { id: { in:scope } }) },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.stockLevel.groupBy({ where, by: ["godownId"], _sum: { quantity: true } }),
    prisma.$queryRaw`
      SELECT c.id AS "categoryId", c.name AS category, coalesce(sum(l.quantity),0)::float8 AS units
      FROM categories c
      LEFT JOIN products p ON p."categoryId" = c.id AND p."isActive"
      LEFT JOIN product_variants v ON v."productId" = p.id AND v."isActive"
      LEFT JOIN stock_levels l ON l."variantId" = v.id ${restrict}
      GROUP BY c.id ORDER BY c.name`,
    prisma.$queryRaw`
      SELECT v.id AS "variantId", v.sku, p.name AS product, v.colour, v.size, v."reorderLevel",
        coalesce(sum(l.quantity),0)::float8 AS total
      FROM product_variants v JOIN products p ON v."productId" = p.id
      LEFT JOIN stock_levels l ON l."variantId" = v.id ${restrict}
      WHERE v."isActive" AND v."reorderLevel" > 0
      GROUP BY v.id, p.name HAVING coalesce(sum(l.quantity),0) < v."reorderLevel"
      ORDER BY total, v.id`,
    prisma.stockMovement.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 10,
      include: {
        godown: { select: { name: true } },
        createdBy: { select: { id: true, name: true } },
        variant: { select: { sku: true, product: { select: { name: true } } } },
      },
    }),
  ]);

  const units = new Map(unitsByGodown.map(u=>[u.godownId,u._sum.quantity]));
  const stockByGodown = godowns.map((godown) => ({
    godownId: godown.id,
    godown: godown.name,
    units: units.get(godown.id) ?? 0,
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

const salesQuery = z.object({
  months: z.enum(["3", "6", "12"]).default("6"),
  categoryId: z.coerce.number().int().positive().max(2147483647).optional(),
  brandId: z.coerce.number().int().positive().max(2147483647).optional(),
});

type Bestseller = {
  id: number; name: string; modelCode: string | null; category: string | null; brand: string | null;
  kind: "products" | "brands" | "categories"; period: string; units: number; total: number;
  history: Record<string, number>;
};

dashboardRouter.get("/best-sellers", requirePermission("dashboard.view"), async (req, res) => {
  const parsed = salesQuery.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: "Invalid sales filters" });
  const { months, brandId, categoryId } = parsed.data;
  const locations = await visibleGodownIds(req.user!);
  // Stock timestamps are UTC. Group by the shop's calendar, including this month to date.
  const now = new Date();
  const offset = 330 * 60_000;
  const local = new Date(now.getTime() + offset);
  const starts = Array.from({ length: Number(months) }, (_, i) =>
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - Number(months) + i + 1, 1)
  );
  const start = new Date(starts[0]! - offset);
  const rows = locations?.length === 0 ? [] : await prisma.$queryRaw<Bestseller[]>`
    WITH sold AS (
      SELECT p.id, p.name, p."modelCode", b.id AS brand_id, b.name AS brand, c.id AS category_id, c.name AS category,
        to_char(m."createdAt" + interval '330 minutes', 'YYYY-MM') AS period,
        sum(-m."quantityChange"::bigint)::float8 AS units
      FROM stock_movements m
      JOIN product_variants v ON v.id = m."variantId"
      JOIN products p ON p.id = v."productId"
      JOIN brands b ON b.id = p."brandId"
      JOIN categories c ON c.id = p."categoryId"
      WHERE m.reason = 'SALE' AND m."quantityChange" < 0
        AND m."createdAt" >= ${start} AND m."createdAt" <= ${now}
        ${locations ? Prisma.sql`AND m."godownId" IN (${Prisma.join(locations)})` : Prisma.empty}
        ${brandId ? Prisma.sql`AND b.id = ${brandId}` : Prisma.empty}
        ${categoryId ? Prisma.sql`AND c.id = ${categoryId}` : Prisma.empty}
      GROUP BY p.id, b.id, c.id, period
    ), grouped AS (
      SELECT 'products' AS kind, id, name, "modelCode", brand, category, period, units FROM sold
      UNION ALL
      SELECT 'brands', brand_id, brand, NULL, NULL, NULL, period, sum(units)
      FROM sold GROUP BY brand_id, brand, period
      UNION ALL
      SELECT 'categories', category_id, category, NULL, NULL, NULL, period, sum(units)
      FROM sold GROUP BY category_id, category, period
    ), periods AS (
      SELECT * FROM grouped
      UNION ALL
      SELECT kind, id, name, "modelCode", brand, category, 'all', sum(units)
      FROM grouped GROUP BY kind, id, name, "modelCode", brand, category
    ), ranked AS (
      SELECT *, row_number() OVER (PARTITION BY kind, period ORDER BY units DESC, name, id) AS position,
        sum(units) OVER (PARTITION BY kind, period) AS total
      FROM periods
    ), trends AS (
      SELECT kind, id, jsonb_object_agg(period, units) AS history FROM grouped GROUP BY kind, id
    )
    SELECT kind, id, name, "modelCode", brand, category, period, units, total, history
    FROM ranked JOIN trends USING (kind, id)
    WHERE position <= 5 ORDER BY period, kind, position
  `;
  const ranking = (period: string) => {
    const leads = rows.filter(row => row.period === period);
    const leaders = (kind: Bestseller["kind"]) => leads.filter(row => row.kind === kind)
      .map(({ id, name, modelCode, brand, category, units, history }) =>
        ({ id, name, modelCode, brand, category, units, history }));
    return {
      period, units: leads[0]?.total ?? 0,
      products: leaders("products"), brands: leaders("brands"), categories: leaders("categories"),
    };
  };
  res.json({ overall: ranking("all"), monthly: starts.map(t => ranking(new Date(t).toISOString().slice(0, 7))) });
});
