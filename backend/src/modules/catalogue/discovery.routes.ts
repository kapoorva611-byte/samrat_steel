import { Router } from "express";
import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../db.js";
import { AppError } from "../../errors.js";
import { requirePermission } from "../../middleware/auth.js";
import { visibleGodownIds } from "../inventory/godownAccess.js";

export const discoveryRouter = Router();
const view = requirePermission("catalogue.view");
const numberId = (value: unknown) => {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0 || id > 2147483647) throw new AppError("Invalid product");
  return id;
};
export function productIds(value: unknown) {
  if (typeof value !== "string" || value.length > 360) throw new AppError("Invalid product list");
  const list = value.split(",").map(numberId);
  if (list.length > 30) throw new AppError("Select fewer items");
  return list;
}

// Only alphabetic words enter these bounded expressions. Never autocorrect SKUs or model numbers.
function spelling(word: string) {
  if (!/^[a-z]{4,18}$/.test(word)) return Prisma.sql`false`;
  const alternatives: string[] = [];
  for (let i = 0; i < word.length; i++) {
    const left = word.slice(0, i), right = word.slice(i + 1);
    alternatives.push(left + "[a-z]?" + right, left + "[a-z]" + word.slice(i));
    if (i + 1 < word.length) alternatives.push(left + word[i + 1] + word[i] + word.slice(i + 2));
  }
  return Prisma.sql`words ~ ${"\\m(" + alternatives.join("|") + ")s?\\M"}`;
}

discoveryRouter.get("/search", view, async (req, res) => {
  const query = String(req.query.q ?? "").trim().toLowerCase();
  const terms = query.split(/\s+/);
  if (!query || query.length > 100 || terms.length > 8) throw new AppError("Enter a shorter search");
  const search = (fuzzy: boolean) => prisma.$queryRaw<{ id: number }[]>`
    WITH candidates AS (
      SELECT v.id, p.id AS product, p.name, v.sku, p."modelCode",
        lower(concat_ws(' ', p.name,p.series,p."modelCode",b.name,c.name,v.sku,v.colour,v."colourCode",bc.name,v.size)) AS words
      FROM products p JOIN product_variants v ON v."productId"=p.id
      JOIN brands b ON b.id=p."brandId" JOIN categories c ON c.id=p."categoryId"
      LEFT JOIN brand_colours bc ON bc."brandId"=p."brandId" AND bc.code=v."colourCode"
        AND bc."swatchImageId" IS NOT NULL AND v.colour IS NULL
      WHERE p."isActive" AND v."isActive"
    ), ranked AS (
      SELECT *, row_number() OVER (PARTITION BY product ORDER BY (lower(sku)=${query}) DESC,id) AS pos
      FROM candidates WHERE ${Prisma.join(terms.map(t => fuzzy ?
        Prisma.sql`(strpos(words,${t})>0 OR ${spelling(t)})` : Prisma.sql`strpos(words,${t})>0`), " AND ")}
    )
    SELECT id FROM ranked WHERE pos=1
    ORDER BY (lower(sku)=${query}) DESC, (lower("modelCode")=${query}) DESC NULLS LAST,
      (lower(name)=${query}) DESC, name,id LIMIT 10`;
  let hits = await search(false);
  const approximate = !hits.length && terms.some(t => /^[a-z]{4,18}$/.test(t));
  if (approximate) hits = await search(true);
  const stock = req.user!.permissions.includes("stock.view");
  const allowed = stock ? await visibleGodownIds(req.user!) : [];
  const scope = { godown: { isActive: true }, ...(allowed && { godownId: { in: allowed } }) };
  const matches = await prisma.productVariant.findMany({
    where: { id: { in: hits.map(h => h.id) }, isActive: true, product: { isActive: true } },
    select: {
      id: true, colour: true, colourCode: true, size: true, sku: true, manufacturerAvailability: true,
      product: { select: {
        id: true, name: true, modelCode: true, brand: { select: { name: true } },
        images: { where: { approvalStatus: "APPROVED", kind: "PHOTO" },
          select: { id: true, variantId: true }, orderBy: [{ isPrimary: "desc" }, { position: "asc" }] },
      } },
      stockLevels: { where: scope, select: { reserved:true, quantity: true, countedAt: true, godown: { select: { name: true } } } },
      stockMovements: { where: scope, take: 1, select: { id: true } },
    },
  });
  res.json({ approximate, items: hits.flatMap(hit => {
    const v = matches.find(v => v.id === hit.id);
    if (!v) return [];
    const { stockLevels, stockMovements, product, ...variant } = v;
    const { images, ...model } = product;
    return [{ ...variant, product: model, imageId: (images.find(i => i.variantId === v.id) ?? images.find(i => !i.variantId))?.id,
      ...(stock && {
        total: stockLevels.reduce((a, l) => a + l.quantity - l.reserved, 0),
        counted: !!stockMovements.length || stockLevels.some(l => l.quantity > 0 || l.countedAt),
        locations: stockLevels.filter(l => l.quantity > l.reserved).map(l => ({ name: l.godown.name, quantity: l.quantity-l.reserved })),
      }),
    }];
  }) });
});

const safeDetails = (input: unknown) => Array.isArray(input)
  ? input.flatMap(s => typeof s?.label === "string" && typeof s?.value === "string" &&
    /^(material|frame|dimensions?|finish|weight|height|width|depth|length|capacity|fabric|style|seating|size|warranty|wood|upholstery|features|सामग्री|आकार|वजन)$/i.test(s.label.trim())
    ? [{ label: s.label, value: s.value }] : []) : [];
function dimensions(input: unknown) {
  return Object.fromEntries(Object.entries(input ?? {}).filter(([k,v]) =>
    ["height","width","depth","length","diameter","seatHeight"].includes(k) && typeof v === "number"));
}

// Staff presentation mode is still authenticated. Build an explicit allowlist without quantities or notes.
discoveryRouter.get("/:id/display", view, async (req, res) => {
  const id = numberId(req.params.id);
  const showStock = req.user!.permissions.includes("stock.view");
  const allowed = showStock ? await visibleGodownIds(req.user!) : [];
  const scope = { godown: { isActive: true }, ...(allowed && { godownId: { in: allowed } }) };
  const product = await prisma.product.findFirst({
    where: { id, isActive: true },
    select: {
      id: true, name: true, modelCode: true, dimensions: true, specifications: true,
      brand: { select: { id: true, name: true } },
      images: { where: { approvalStatus: "APPROVED", OR: [{ variantId: null }, { variant: { isActive: true } }] },
        select: { id: true, variantId: true, kind: true, isPrimary: true, position: true }, orderBy: { position: "asc" } },
      variants: { where: { isActive: true }, orderBy: { id: "asc" },
        select: { id: true, colour: true, colourCode: true, size: true, swatchHex: true, dimensions: true,
          specifications: true, manufacturerAvailability: true,
          stockLevels: { where: scope, select: { reserved:true, quantity: true, countedAt: true } },
          stockMovements: { where: scope, take: 1, select: { id: true } } } },
    },
  });
  if (!product || !product.variants.length) throw new AppError("Product not found", 404);
  const codes = product.variants.flatMap(v => v.colourCode ? [v.colourCode] : []);
  const palette = codes.length ? await prisma.brandColour.findMany({
    where: { brandId: product.brand.id, code: { in: codes }, swatchImage: { reviewStatus: "APPROVED", rightsStatus: "VERIFIED" } },
    select: { id: true, name: true, code: true },
  }) : [];
  res.json({
    ...product, specifications: safeDetails(product.specifications), dimensions: dimensions(product.dimensions),
    variants: product.variants.map(({ stockLevels, stockMovements, ...v }) => {
      const sample = palette.find(s => s.code === v.colourCode && (!v.colour || s.name === v.colour));
      return {
        ...v, specifications: safeDetails(v.specifications), dimensions: dimensions(v.dimensions),
        colour: v.colour ?? sample?.name, librarySampleId: sample?.id,
        availability: stockLevels.some(l => l.quantity > l.reserved) ? "In stock" :
          showStock && (stockLevels.some(l => l.countedAt) || stockMovements.length) ? "Out of stock" : "Check availability",
      };
    }),
  });
});

discoveryRouter.get("/:id/similar", view, requirePermission("stock.view"), async (req,res) => {
  const id = numberId(req.params.id);
  const allowed = await visibleGodownIds(req.user!);
  if (allowed?.length === 0) return res.json([]);
  const alternatives = await prisma.$queryRaw<{id:number; name:string; modelCode:string|null; brand:string}[]>`
    SELECT p.id, p.name, p."modelCode", b.name AS brand
    FROM products src JOIN products p ON p."categoryId"=src."categoryId" AND p.id<>src.id
    JOIN brands b ON p."brandId"=b.id JOIN product_variants v ON v."productId"=p.id
    JOIN stock_levels l ON l."variantId"=v.id JOIN godowns g ON g.id=l."godownId"
    WHERE src.id=${id} AND src."isActive" AND p."isActive" AND v."isActive" AND g."isActive" AND l.quantity>l.reserved
      ${allowed ? Prisma.sql`AND g.id IN (${Prisma.join(allowed)})` : Prisma.empty}
    GROUP BY p.id, src.id, b.id
    ORDER BY ((p."brandId"=src."brandId")::int * 3 +
      CASE WHEN p.dimensions=src.dimensions AND p.dimensions <> '{}'::jsonb THEN 2 ELSE 0 END +
      CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(src.specifications)='array'
        THEN src.specifications ELSE '[]'::jsonb END) spec WHERE p.specifications @> jsonb_build_array(spec)) THEN 2 ELSE 0 END +
      max(CASE WHEN EXISTS (SELECT 1 FROM product_variants sv WHERE sv."productId"=src.id
        AND sv."isActive" AND lower(sv.colour)=lower(v.colour)) THEN 1 ELSE 0 END)) DESC, p.name,p.id LIMIT 3`;
  res.json(alternatives);
});
