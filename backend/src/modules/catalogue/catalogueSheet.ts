import type { Prisma } from "../../generated/prisma/client.js";
import { AppError } from "../../errors.js";
import { normal } from "../spreadsheets.js";
import { createProductSchema } from "./product.schemas.js";
import { optionKey } from "./products.routes.js";
import type { TabularRow } from "./catalogueImport.parser.js";

const columns = {
  brand: ["brand", "manufacturer", "company", "company name"],
  category: ["category", "product type", "type"],
  name: ["product name", "product", "name"],
  modelName: ["model name"],
  modelCode: ["model code", "model", "model no", "code", "model number"],
  series: ["series", "collection"],
  description: ["description", "details"],
  specifications: ["specifications", "specs", "specification"],
  material: ["material"],
  dimensions: ["dimensions", "dimension"],
  sku: ["sku", "variant code", "item code"],
  colour: ["colour", "color"],
  colourCode: ["colour code", "color code", "manufacturer colour code"],
  size: ["size", "configuration"],
  listPrice: ["price", "list price", "mrp"],
  quantity: ["quantity", "qty", "stock", "opening stock"],
  image: ["image", "photo"],
};
function read(row: TabularRow) {
  const cells = new Map(
    Object.entries(row.values).map(([k, v]) => [normal(k).replace(/[._ -]+/g, ""), v.trim()]),
  );
  const fields: Record<string, string> = {};
  for (const [key, names] of Object.entries(columns)) {
    const value = names.map((n) => cells.get(n.replaceAll(" ", ""))).find(Boolean);
    if (value) fields[key] = value;
  }
  fields.name ||= fields.modelName || fields.modelCode || "";
  if (fields.modelName && fields.name !== fields.modelName) {
    if (!fields.modelCode || fields.series) fields.name += " · " + fields.modelName;
    else fields.series = fields.modelName;
  }
  return fields;
}
type Variant = { sku?: string; size?: string; colour?: string; colourCode?: string; swatchHex?: string; listPrice?: string };
export type Proposal = {
  name: string;
  brand: string;
  category: string;
  modelCode?: string;
  series?: string;
  description?: string;
  specifications: { label: string; value: string }[];
  variants: Variant[];
};
const key = (...parts: (string | null | undefined)[]) => JSON.stringify(parts.map(normal));
export async function catalogueIndex(db: Prisma.TransactionClient, proposals: Proposal[]) {
  // Only load detailed records that could match this batch. Keep the same
  // trimmed case-insensitive comparisons, including global SKU conflicts.
  const keys = (values: (string | undefined | null)[]) => [...new Set(values.map(normal).filter(Boolean))];
  const names = keys(proposals.map(p => p.name));
  const codes = keys(proposals.map(p => p.modelCode));
  const skuKeys = keys(proposals.flatMap(p => p.variants?.map(v => v.sku) ?? []));
  const candidates = await db.$queryRaw<{ id: number }[]>`
    SELECT id FROM products WHERE lower(trim(name)) = ANY(${names}::text[])
      OR lower(trim("modelCode")) = ANY(${codes}::text[])
    UNION SELECT "productId" FROM product_variants WHERE lower(trim(sku)) = ANY(${skuKeys}::text[])`;
  const brands = await db.brand.findMany({ select: { id: true, name: true } });
  const categories = await db.category.findMany({ select: { id: true, name: true } });
  const products = await db.product.findMany({
    where: { id: { in: candidates.map(c => c.id) } },
    select: {
      id: true,
      name: true,
      brandId: true,
      categoryId: true,
      modelCode: true,
      isActive: true,
      description: true,
      series: true,
      specifications: true,
      updatedAt: true,
      variants: {
        select: { id: true, sku: true, colour: true, colourCode: true, size: true, isActive: true },
      },
    },
  });
  const byCode = new Map(
    products.filter((p) => p.modelCode).map((p) => [key(String(p.brandId), p.modelCode), p]),
  );
  const byName = new Map<string, typeof products>();
  for (const p of products) {
    const nameKey = key(String(p.brandId), String(p.categoryId), p.name);
    const matches = byName.get(nameKey) ?? [];
    matches.push(p);
    byName.set(nameKey, matches);
  }
  const skus = new Map(products.flatMap((p) => p.variants.map((v) => [normal(v.sku), v] as const)));
  const brandIds = new Map(brands.map((b) => [normal(b.name), b.id]));
  const categoryIds = new Map(categories.map((b) => [normal(b.name), b.id]));
  return (p: Proposal) => {
    const brandId = brandIds.get(normal(p.brand)),
      categoryId = categoryIds.get(normal(p.category));
    const named = (byName.get(key(String(brandId), String(categoryId), p.name)) ?? []).filter(
      (product) => !p.modelCode || !product.modelCode || normal(product.modelCode) === normal(p.modelCode),
    );
    const coded = p.modelCode ? byCode.get(key(String(brandId), p.modelCode)) : undefined;
    if (!coded && named.length > 1)
      throw new AppError("Several products have this name. Supply the model code.");
    const product = coded ?? named[0];
    if (
      product &&
      (!product.isActive ||
        product.categoryId !== categoryId ||
        (normal(product.name) !== normal(p.name) && normal(p.name) !== normal(p.modelCode)) ||
        (p.modelCode && product.modelCode && normal(p.modelCode) !== normal(product.modelCode)))
    ) {
      throw new AppError("Conflicting or inactive product. Check name, brand, category and model code.");
    }
    const additions: Variant[] = [];
    const options = new Set<string>();
    for (const v of p.variants) {
      const option = optionKey(v);
      const sku = v.sku && skus.get(normal(v.sku));
      const hasOption = !!(v.colour || v.colourCode || v.size);
      const same = product?.variants.find((other) => optionKey(other) === option);
      if (sku) {
        if (
          !sku.isActive ||
          !product?.variants.some((other) => other.id === sku.id) ||
          (hasOption && sku.id !== same?.id)
        )
          throw new AppError("SKU " + v.sku + " belongs to another model, option or inactive variant");
        continue;
      }
      if (same && !same.isActive) throw new AppError("Reactivate this variant in Products first");
      if (!v.sku && (same || (!hasOption && product?.variants.length))) continue;
      if (same || options.has(option)) throw new AppError("Duplicate colour and size. Check the SKU.");
      options.add(option);
      additions.push(v);
    }
    return {
      brandId: brandId ?? null,
      categoryId: categoryId ?? null,
      productId: product?.id ?? null,
      additions,
      product,
    };
  };
}

export async function planCatalogue(db: Prisma.TransactionClient, rows: TabularRow[]) {
  if (!rows.length || rows.length > 20000) throw new AppError("Provide 1 to 20,000 catalogue rows");
  const groups = new Map<string, { data: Proposal; rows: TabularRow[]; errors: string[] }>();
  const codes = new Map<string, string>(),
    names = new Map<string, string>(),
    skus = new Map<string, number>();
  for (const row of rows) {
    const f = read(row);
    const name = f.name!,
      brand = f.brand || "",
      category = f.category || "";
    const codeKey = key(brand, f.modelCode),
      nameKey = key(brand, category, name);
    const id = f.modelCode ? codeKey : nameKey;
    const group = groups.get(id) ?? {
      data: { name, brand, category, variants: [], specifications: [] },
      rows: [],
      errors: [],
    };
    groups.set(id, group);
    group.rows.push(row);
    const error = (message: string) => group.errors.push("Row " + row.rowNumber + ": " + message);
    if (!name || !brand || !category) error("Enter brand, category and a product name or model");
    if (
      (f.modelCode && codes.has(codeKey) && codes.get(codeKey) !== nameKey) ||
      (names.has(nameKey) && names.get(nameKey) !== id && (!f.modelCode || names.get(nameKey) === nameKey))
    )
      error("Conflicting model code or name");
    if (f.modelCode) codes.set(codeKey, nameKey);
    names.set(nameKey, id);
    const data = group.data;
    for (const field of ["description", "modelCode", "series"] as const) {
      if (data[field] && f[field] && normal(data[field]) !== normal(f[field])) error("Conflicting " + field);
      if (f[field]) data[field] = f[field];
    }
    const specs = (f.specifications || "")
      .split(/[;\n]/)
      .filter((x) => x.trim())
      .map((x) => {
        const i = x.indexOf(":");
        return i > 0
          ? { label: x.slice(0, i).trim(), value: x.slice(i + 1).trim() }
          : { label: "Details", value: x.trim() };
      });
    if (f.material) specs.unshift({ label: "Material", value: f.material });
    if (f.dimensions) specs.push({ label: "Dimensions", value: f.dimensions });
    if (
      specs.length &&
      data.specifications.length &&
      JSON.stringify(specs) !== JSON.stringify(data.specifications)
    )
      error("Conflicting specifications");
    if (specs.length) data.specifications = specs;
    const variant: Variant = {};
    for (const field of ["sku", "colour", "colourCode", "size", "listPrice"] as const)
      if (f[field]) variant[field] = f[field];
    if (variant.sku) {
      variant.sku = variant.sku.toUpperCase();
      if (skus.has(variant.sku)) error("Duplicate SKU from row " + skus.get(variant.sku));
      skus.set(variant.sku, row.rowNumber);
    }
    if (Object.keys(variant).length) data.variants.push(variant);
  }
  const targets = new Set<number>();
  const match = await catalogueIndex(db, [...groups.values()].map(g => g.data));
  return [...groups.values()].map(({ data, rows, errors }) => {
    if (!data.variants.length) data.variants.push({});
    const parsed = createProductSchema.safeParse({ ...data, brandId: 1, categoryId: 1 });
    if (!parsed.success) errors.push(...parsed.error.issues.map((i) => i.path.join(" ") + ": " + i.message));
    let info;
    try {
      info = match(data);
    } catch (e) {
      errors.push((e as Error).message);
    }
    if (info?.productId) {
      if (targets.has(info.productId))
        errors.push("Another model already matches this product. Check the model code.");
      targets.add(info.productId);
    }
    return {
      rowKey: String(rows[0]!.rowNumber),
      sourceRows: rows.map((r) => r.values),
      extractedData: data,
      matchInfo: {
        productId: info?.productId ?? null,
        newVariants: info?.additions.length ?? 0,
        newBrand: !info?.brandId,
        newCategory: !info?.categoryId,
        rowNumbers: rows.map((r) => r.rowNumber),
      },
      error: errors.join(". ") || null,
      status: errors.length ? ("ERROR" as const) : ("PENDING" as const),
    };
  });
}
