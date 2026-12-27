import { z } from "zod";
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
type Variant = {
  sku?: string;
  size?: string;
  colour?: string;
  colourCode?: string;
  swatchHex?: string;
  listPrice?: string;
};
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
export const updateChoices = z.object({
  targetProductId: z.number().int().positive().max(2147483647).optional(),
  overwrite: z
    .array(z.enum(["name", "category", "series", "description", "specifications", "modelCode", "variants"]))
    .default([]),
  assignOption: z.number().int().min(-1).max(99).optional(),
});
export type UpdateChoices = z.infer<typeof updateChoices>;
const identity = (value?: string | null) => normal(value).replace(/[\s._/-]+/g, "");
class AmbiguousProduct extends AppError {}
const detailFields = ["colour", "colourCode", "size", "swatchHex"] as const;

export async function catalogueIndex(
  db: Prisma.TransactionClient,
  proposals: Proposal[],
  targets: number[] = [],
) {
  const keys = (values: (string | undefined | null)[]) => [...new Set(values.map(normal).filter(Boolean))];
  const labels = keys(proposals.flatMap((p) => [identity(p.name), identity(p.modelCode)]));
  const skuKeys = keys(proposals.flatMap((p) => p.variants?.map((v) => v.sku) ?? []));
  const candidates = await db.$queryRaw<{ id: number }[]>`
    SELECT id FROM products WHERE regexp_replace(lower(name),'[[:space:]._/-]+','','g') = ANY(${labels}::text[])
      OR regexp_replace(lower("modelCode"),'[[:space:]._/-]+','','g') = ANY(${labels}::text[])
    UNION SELECT "productId" FROM product_variants WHERE lower(trim(sku)) = ANY(${skuKeys}::text[])`;
  const brands = await db.brand.findMany({ select: { id: true, name: true } });
  const categories = await db.category.findMany({ select: { id: true, name: true } });
  const products = await db.product.findMany({
    where: { id: { in: [...targets, ...candidates.map((c) => c.id)] } },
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
        orderBy: { id: "asc" },
        select: {
          id: true,
          sku: true,
          colour: true,
          colourCode: true,
          size: true,
          swatchHex: true,
          isActive: true,
          updatedAt: true,
          purchaseInvoiceLines: { select: { id: true }, take: 1 },
        },
      },
    },
  });
  const categoryNames = new Map(categories.map((c) => [c.id, c.name]));
  const byId = new Map(products.map((p) => [p.id, p]));
  const byName = new Map<string, typeof products>(),
    byCode = new Map<string, typeof products>();
  const skus = new Map<string, { productId: number; variantId: number }>();
  const invoiceItems = new Set<number>();
  for (const p of products) {
    for (const [map, value] of [
      [byName, p.name],
      [byCode, p.modelCode],
    ] as const) {
      if (!identity(value)) continue;
      const k = key(String(p.brandId), identity(value));
      const list = map.get(k) ?? [];
      list.push(p);
      map.set(k, list);
    }
    for (const v of p.variants) {
      skus.set(normal(v.sku), { productId: p.id, variantId: v.id });
      if (v.purchaseInvoiceLines.length) invoiceItems.add(p.id);
    }
  }
  const categoryIds = new Map(categories.map((b) => [normal(b.name), b.id]));
  return (p: Proposal, options: Partial<UpdateChoices> = {}) => {
    const matchingBrands = brands.filter((b) => normal(b.name) === normal(p.brand));
    if (matchingBrands.length > 1) throw new AppError("Several brands match. Check the brand name.");
    const brandId = matchingBrands[0]?.id,
      categoryId = categoryIds.get(normal(p.category));
    const brandKey = (label?: string) => key(String(brandId), identity(label));
    const coded = p.modelCode ? (byCode.get(brandKey(p.modelCode)) ?? []) : [];
    const sameName = byName.get(brandKey(p.name)) ?? [];
    // A bill can contain just the manufacturer's model number as the item name.
    const onBill = [
      ...(p.modelCode ? (byName.get(brandKey(p.modelCode)) ?? []) : []),
      ...(byCode.get(brandKey(p.name)) ?? []),
    ].filter((x) => invoiceItems.has(x.id));
    const named = [...new Set([...sameName, ...onBill])].filter(
      (x) =>
        (!p.modelCode || !x.modelCode || identity(p.modelCode) === identity(x.modelCode)) &&
        (x.categoryId === categoryId ||
          invoiceItems.has(x.id) ||
          normal(categoryNames.get(x.categoryId)) === "uncategorised" ||
          normal(p.category) === "uncategorised"),
    );
    const skuTargets = new Set(
      p.variants.flatMap((v) => {
        const sku = skus.get(normal(v.sku));
        return sku ? [sku.productId] : [];
      }),
    );
    if (coded.length > 1 || skuTargets.size > 1)
      throw new AppError("Conflicting model codes or SKUs. Check the catalogue.");
    const skuProduct = byId.get([...skuTargets][0] ?? 0);
    const direct = coded[0] ?? skuProduct;
    if (!direct && named.length > 1 && !options.targetProductId)
      throw new AmbiguousProduct(
        "Several products have this name. Supply the model code or choose the product.",
      );
    const product = options.targetProductId ? byId.get(options.targetProductId) : (direct ?? named[0]);
    if (options.targetProductId && !product) throw new AppError("The selected product no longer exists.");
    if (
      product &&
      (!product.isActive ||
        product.brandId !== brandId ||
        (coded.length && product !== coded[0]) ||
        (skuProduct && product !== skuProduct) ||
        (p.modelCode && product.modelCode && identity(p.modelCode) !== identity(product.modelCode)) ||
        (named.length && !named.includes(product) && !coded.length))
    )
      throw new AppError("Conflicting or inactive product. Check name, brand, category and model code.");

    const changes: Record<string, Prisma.JsonValue> = {};
    const onInvoice = !!product && invoiceItems.has(product.id);
    if (product) {
      for (const field of [
        "name",
        "category",
        "modelCode",
        "description",
        "series",
        "specifications",
      ] as const) {
        const value = p[field];
        if (
          !value?.length ||
          (field === "category" && normal(p.category) === "uncategorised") ||
          (field === "name" && normal(p.name) === normal(p.modelCode))
        )
          continue;
        const old = field === "category" ? categoryNames.get(product.categoryId) : product[field];
        const same =
          field === "specifications"
            ? Array.isArray(old) &&
              old.length === p.specifications.length &&
              p.specifications.every((v, i) => JSON.stringify(old[i]) === JSON.stringify(v))
            : typeof old === "string" && normal(old) === normal(String(value));
        if (!same) changes[field] = old ?? null;
      }
    }
    const additions: Variant[] = [];
    const used = new Set<number>();
    const variantChanges: {
      id: number;
      sku: string;
      index: number;
      fields: Variant;
      before: Record<string, string | null>;
    }[] = [];
    const variants = product?.variants ?? [];
    // Never guess which counted option a newly listed colour belongs to.
    const unlabelled = variants.filter(
      (v) =>
        v.isActive &&
        !v.colour &&
        !v.colourCode &&
        v.purchaseInvoiceLines.length &&
        !p.variants.some((row) => normal(row.sku) === normal(v.sku)),
    );
    const blank = unlabelled.length === 1 ? unlabelled[0] : undefined;
    const assignable: number[] = [];
    const seen = new Set<string>();
    for (const [index, v] of p.variants.entries()) {
      const option = optionKey(v);
      const hasOption = !!(v.colour || v.colourCode || v.size);
      const sku = skus.get(normal(v.sku));
      const exact = variants.find((other) => optionKey(other) === option);
      const similar = hasOption
        ? variants.filter(
            (other) =>
              (!v.size || !other.size || normal(other.size) === normal(v.size)) &&
              ((v.colour && normal(v.colour) === normal(other.colour)) ||
                (v.colourCode && normal(v.colourCode) === normal(other.colourCode)) ||
                (!v.colour && !v.colourCode && v.size && normal(v.size) === normal(other.size))),
          )
        : [];
      let existing = sku ? variants.find((other) => other.id === sku.variantId) : exact;
      if (!existing && similar.length > 1)
        throw new AppError("Several variants match. Check the SKU, colour and size.");
      existing ??= similar[0];
      if (!existing && !hasOption && variants.length && !v.sku) continue;
      if (!existing && hasOption && unlabelled.length > 1)
        throw new AppError("Several unlabelled variants. Use the existing SKU to identify the correct one.");
      if (
        !existing &&
        blank &&
        hasOption &&
        (!blank.size || !v.size || normal(v.size) === normal(blank.size))
      ) {
        assignable.push(index);
        if (options.assignOption === index) existing = blank;
      }
      if (existing) {
        if (!existing.isActive || used.has(existing.id) || (hasOption && exact && existing !== exact))
          throw new AppError("Conflicting or inactive variant. Check the SKU, colour and size.");
        if (v.sku && !sku && !existing.purchaseInvoiceLines.length)
          throw new AppError("Duplicate colour and size. Check the SKU.");
        const fields: Variant = {},
          before: Record<string, string | null> = {};
        for (const field of detailFields) {
          const incoming = v[field],
            old = existing[field];
          if (!incoming || normal(old) === normal(incoming)) continue;
          if (old && field !== "swatchHex")
            throw new AppError("Conflicting colour or size for " + existing.sku + ". Check the variant.");
          fields[field] = incoming;
          before[field] = old;
        }
        if (Object.keys(fields).length)
          variantChanges.push({ id: existing.id, sku: existing.sku, index, fields, before });
        if (seen.has(optionKey({ ...existing, ...fields })))
          throw new AppError("Duplicate colour and size. Check the SKU.");
        seen.add(optionKey({ ...existing, ...fields }));
        used.add(existing.id);
        continue;
      }
      if (seen.has(option)) throw new AppError("Duplicate colour and size. Check the SKU.");
      seen.add(option);
      additions.push(v);
    }
    if (
      options.assignOption != null &&
      ((options.assignOption >= 0 && !assignable.includes(options.assignOption)) || !assignable.length)
    )
      throw new AppError("Check which option matches the unlabelled stock.");
    const assignment =
      blank && assignable.length && (!used.has(blank.id) || (options.assignOption ?? -1) >= 0)
        ? { sku: blank.sku, choices: assignable }
        : null;
    const requiresReview = !!(
      Object.keys(changes).length ||
      variantChanges.length ||
      assignment ||
      options.targetProductId
    );
    const review = {
      changes,
      variantChanges,
      assignment,
      requiresReview,
      onInvoice,
      currentName: product?.name ?? null,
      currentVersion: product?.updatedAt.toISOString() ?? null,
      variantVersion: product?.variants.map((v) => v.id + ":" + v.updatedAt.getTime()).join(",") ?? null,
      ...(options.targetProductId && { targetProductId: options.targetProductId }),
      ...(options.assignOption != null && { assignOption: options.assignOption }),
      overwrite: options.overwrite ?? [],
    };
    return {
      brandId: brandId ?? null,
      categoryId: categoryId ?? null,
      productId: product?.id ?? null,
      additions,
      product,
      review,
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
  const match = await catalogueIndex(
    db,
    [...groups.values()].map((g) => g.data),
  );
  return [...groups.values()].map(({ data, rows, errors }) => {
    if (!data.variants.length) data.variants.push({});
    const parsed = createProductSchema.safeParse({ ...data, brandId: 1, categoryId: 1 });
    if (!parsed.success) errors.push(...parsed.error.issues.map((i) => i.path.join(" ") + ": " + i.message));
    let info,
      canLink = false;
    try {
      info = match(data);
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      canLink = !errors.length && e instanceof AmbiguousProduct;
      errors.push(e.message);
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
        ...info?.review,
        ...(canLink && { canLink }),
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
