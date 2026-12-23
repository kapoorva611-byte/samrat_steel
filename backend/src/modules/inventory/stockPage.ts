import { Prisma } from "../../generated/prisma/client.js";

// Compute totals for the whole filtered set, returning only one page of product IDs.
// Both balances and count history use the same employee/location boundary.
export async function stockPage(db: Prisma.TransactionClient, filters: {
  locations: number[] | null; search: string; brandId?: number | undefined; categoryId?: number | undefined;
  status: string; inStockOnly: boolean; page: number; pageSize: number;
}) {
  const { locations, search, brandId, categoryId, status, inStockOnly, page, pageSize } = filters;
  const scope = (column: Prisma.Sql) => locations === null ? Prisma.empty :
    locations.length ? Prisma.sql`AND ${column} IN (${Prisma.join(locations)})` : Prisma.sql`AND FALSE`;
  const term = "%" + search.replace(/[\\%_]/g, "\\$&") + "%";
  const searchClause = !search ? Prisma.empty : Prisma.sql`AND (
    p.name ILIKE ${term} OR p."modelCode" ILIKE ${term} OR p.series ILIKE ${term}
    OR b.name ILIKE ${term} OR c.name ILIKE ${term}
    OR EXISTS (SELECT 1 FROM product_variants x WHERE x."productId"=p.id AND x."isActive"
        AND (x.sku ILIKE ${term} OR x.colour ILIKE ${term} OR x."colourCode" ILIKE ${term})))`;
  const [row] = await db.$queryRaw<{
    ids: number[]; recorded: string[]; productCount: number; variantCount: number; totalUnits: number;
    locationTotals: { godownId: number; quantity: number }[];
  }[]>`
    WITH models AS (
      SELECT p.id,p.name FROM products p JOIN brands b ON b.id=p."brandId"
        JOIN categories c ON c.id=p."categoryId"
      WHERE p."isActive"
        ${brandId ? Prisma.sql`AND p."brandId"=${brandId}` : Prisma.empty}
        ${categoryId ? Prisma.sql`AND p."categoryId"=${categoryId}` : Prisma.empty}
        ${searchClause}
    ), levels AS (
      SELECT l."variantId",l."godownId",l.quantity,l."countedAt" IS NOT NULL OR l.quantity > 0 OR
        EXISTS (SELECT 1 FROM stock_movements h WHERE h."variantId"=l."variantId" AND h."godownId"=l."godownId") AS counted
      FROM stock_levels l WHERE true ${scope(Prisma.sql`l."godownId"`)}
    ), options AS (
      SELECT v.id,v."productId",v."reorderLevel",COALESCE(sum(l.quantity),0) AS units,
        COALESCE(bool_or(l.counted),false) AS counted
      FROM product_variants v JOIN models m ON m.id=v."productId"
        LEFT JOIN levels l ON l."variantId"=v.id WHERE v."isActive" GROUP BY v.id
    ), eligible AS (
      SELECT m.id,m.name,count(v.id) AS variants,COALESCE(sum(v.units),0) AS units
      FROM models m LEFT JOIN options v ON v."productId"=m.id GROUP BY m.id,m.name
      HAVING true
        ${inStockOnly || status === "in" ? Prisma.sql`AND sum(v.units)>0` : Prisma.empty}
        ${status === "out" ? Prisma.sql`AND sum(v.units)=0 AND bool_or(v.counted)` : Prisma.empty}
        ${status === "uncounted" ? Prisma.sql`AND bool_or(NOT v.counted)` : Prisma.empty}
        ${status === "low" ? Prisma.sql`AND bool_or(v.units<v."reorderLevel")` : Prisma.empty}
    ), locations AS (
      SELECT l."godownId",sum(l.quantity) AS quantity FROM levels l JOIN options v ON v.id=l."variantId"
        JOIN eligible m ON m.id=v."productId" WHERE l.counted GROUP BY l."godownId"
    )
    , page AS (SELECT id,name FROM eligible ORDER BY name,id LIMIT ${pageSize} OFFSET ${(page-1)*pageSize})
    SELECT ARRAY(SELECT id FROM page ORDER BY name,id) AS ids,
      ARRAY(SELECT concat(l."variantId",'/',l."godownId") FROM levels l
        JOIN options v ON v.id=l."variantId" JOIN page p ON p.id=v."productId" WHERE l.counted) AS recorded,
      count(*)::int AS "productCount",COALESCE(sum(variants),0)::int AS "variantCount",
      COALESCE(sum(units),0)::float8 AS "totalUnits",
      COALESCE((SELECT json_agg(locations) FROM locations),'[]') AS "locationTotals"
    FROM eligible`;
  return row!;
}
