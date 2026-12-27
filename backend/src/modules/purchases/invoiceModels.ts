import { skuGenerator } from "../catalogue/sku.js";
import { sellingPrice } from "./purchase.schemas.js";
import { z } from "zod";
import type { Prisma, PurchaseInvoiceLine } from "../../generated/prisma/client.js";
import { AppError } from "../../errors.js";
import { mappingKey } from "./invoiceMatching.js";

export const invoiceModel = z.object({
  name: z.string().trim().min(1).max(120),
  brand: z.string().trim().min(1).max(100),
  category: z.string().trim().max(100).default(""),
  modelCode: z.string().trim().max(60).default(""),
  colour: z.string().trim().max(60).default(""),
  size: z.string().trim().max(60).default(""),
});
const savedModel = invoiceModel.extend({sellingPrice:sellingPrice.optional()});
export type InvoiceModel = z.infer<typeof savedModel>;

type Line = { supplierProductCode?: string | null; description?: string | null };
const key = (value?: string | null) =>
  (value ?? "").normalize("NFKC").toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
export const sourceKey = (line: Line) => mappingKey(line)?.toUpperCase() || null;

export function draftFor(data: unknown, lineId: number) {
  const drafts = (data as { invoiceModels?: Record<string, unknown> } | null)?.invoiceModels;
  return savedModel.safeParse(drafts?.[lineId]).data;
}

export function checkProposals(lines: (Line & { newModel?: InvoiceModel })[]) {
  const seen = new Set<string>();
  for (const line of lines) {
    const m = line.newModel;
    if (!m) continue;
    const code = sourceKey(line);
    if (!code || !key(m.name) || !key(m.brand))
      throw new AppError("Enter a model name, brand and a short bill description or supplier code.");
    const option = [key(m.brand), key(m.colour), key(m.size)];
    const labels = [m.name, m.modelCode].filter(Boolean).map((label) => JSON.stringify([...option, key(label)]));
    if (labels.some((label) => seen.has(label)) || lines.filter((l) => sourceKey(l) === code).length > 1)
      throw new AppError("Repeated invoice item: " + m.name + ". Combine quantities or check the product codes.", 409);
    labels.forEach((label) => seen.add(label));
  }
}

// Resolve at the time of physical approval. Other invoices or catalogue uploads
// may have created the product since this invoice was recorded.
export async function resolveInvoiceModels(
  tx: Prisma.TransactionClient,
  invoice: { id: number; supplierId: number; extractionData: unknown; lines: PurchaseInvoiceLine[] },
  lines: PurchaseInvoiceLine[],
  userId: number,
  links: { invoiceLineId: number; variantId: number }[],
) {
  const resolved = new Map<number, number>();
  if (!lines.length) return resolved;
  await tx.$executeRaw`LOCK TABLE brands, categories, products, product_variants IN SHARE ROW EXCLUSIVE MODE`;
  const brands = await tx.brand.findMany({ select: { id: true, name: true } });
  const categories = await tx.category.findMany({ select: { id: true, name: true } });
  const mappings = await tx.supplierProductMapping.findMany({ where: { supplierId: invoice.supplierId } });
  // Preserve punctuation and Unicode matching for legacy model names without
  // fetching every product's variants. Read candidate names in bounded pages.
  const names = new Set<string>(), brandNames = new Set<string>();
  for (const line of lines) {
    const model = draftFor(invoice.extractionData, line.id);
    if (!model) throw new AppError("This line needs a reviewed invoice model.", 409);
    brandNames.add(key(model.brand));
    for (const label of [model.name, model.modelCode, line.supplierProductCode])
      if (key(label)) names.add(key(label));
  }
  const brandIds = brands.filter(b => brandNames.has(key(b.name))).map(b => b.id);
  const candidates: number[] = [];
  let after = 0;
  while (brandIds.length) {
    const page = await tx.product.findMany({
      where: { brandId: { in: brandIds }, id: { gt: after } },
      select: { id: true, name: true, modelCode: true }, orderBy: { id: "asc" }, take: 500,
    });
    for (const p of page) {
      if (names.has(key(p.name)) || names.has(key(p.modelCode))) candidates.push(p.id);
    }
    if (page.length < 500) break;
    after = page[page.length - 1]!.id;
  }
  const codes = lines.flatMap(l => l.supplierProductCode ? [l.supplierProductCode.trim()] : []);
  const products = await tx.product.findMany({
    where: { OR: [
      { id: { in: candidates } },
      { variants: { some: { id: { in: links.map(l => l.variantId) } } } },
      { variants: { some: { sku: { in: codes, mode: "insensitive" } } } },
    ] },
    select: { id: true, brandId: true, categoryId: true, name: true, modelCode: true, isActive: true,
      variants: { select: { id: true, isActive: true, sku: true, colour: true, colourCode: true, size: true } } },
  });
  const generate = await skuGenerator(tx, products.flatMap(p => p.variants));
  const used = new Set(invoice.lines.map((l) => l.variantId));
  for (const line of lines) {
    const model = draftFor(invoice.extractionData, line.id);
    const code = mappingKey(line);
    if (!model || !code) throw new AppError("This line needs a reviewed invoice model.", 409);
    const conflict = () => new AppError("Check " + model.name + ". Choose the correct existing variant before approving.", 409);
    const selected = links.find((l) => l.invoiceLineId === line.id);
    const saved = mappings.filter((m) => m.supplierProductCode.toUpperCase() === code.toUpperCase());
    const sku = line.supplierProductCode?.trim().toUpperCase();
    const identifiers = new Set([
      ...saved.map((m) => m.variantId),
      ...products.flatMap((p) => p.variants.filter((v) => v.sku.toUpperCase() === sku).map((v) => v.id)),
    ]);
    let variantId = selected?.variantId;
    if (variantId) {
      if (!products.some((p) => p.isActive && p.variants.some((v) => v.isActive && v.id === variantId)))
        throw conflict();
    } else {
      const matches = brands.filter((b) => key(b.name) === key(model.brand));
      if (matches.length > 1) throw conflict();
      const brand = matches[0];
      const labels = new Set([key(model.name), key(model.modelCode), key(line.supplierProductCode)].filter(Boolean));
      const candidates = products.filter((p) => p.brandId === brand?.id &&
        (labels.has(key(p.name)) || labels.has(key(p.modelCode))));
      if (candidates.length > 1 || identifiers.size > 1) throw conflict();
      let product = candidates[0];
      if (product) {
        if (!product.isActive || (model.modelCode && product.modelCode && key(model.modelCode) !== key(product.modelCode)))
          throw conflict();
        const options = product.variants.filter((v) =>
          (!model.colour || key(v.colour) === key(model.colour) || key(v.colourCode) === key(model.colour)) &&
          (!model.size || key(v.size) === key(model.size)) && (!identifiers.size || identifiers.has(v.id)));
        if (options.length === 1 && options[0]!.isActive) variantId = options[0]!.id;
        else if (options.length || identifiers.size || (!model.colour && !model.size)) throw conflict();
      } else {
        if (identifiers.size) throw conflict();
        const categoryName = model.category || "Uncategorised";
        const cats = categories.filter((c) => key(c.name) === key(categoryName));
        if (cats.length > 1) throw conflict();
        const brandId = brand?.id ?? (await tx.brand.create({ data: { name: model.brand } })).id;
        if (!brand) brands.push({ id: brandId, name: model.brand });
        const categoryId = cats[0]?.id ?? (await tx.category.create({ data: { name: categoryName } })).id;
        if (!cats.length) categories.push({ id: categoryId, name: categoryName });
        const created = await tx.product.create({ data: {
          brandId, categoryId, name: model.name, modelCode: model.modelCode || null, isPublished: false,
        } });
        product = { ...created, variants: [] };
        products.push(product);
      }
      if (!variantId) {
        const variant = await tx.productVariant.create({ data: {
          productId: product.id, sku: generate(product.id, product.variants.length + 1),
          colour: model.colour || null, size: model.size || null,
          listPrice: model.sellingPrice ?? null,
        } });
        product.variants.push(variant);
        variantId = variant.id;
      }
    }
    if (used.has(variantId)) throw new AppError("Two lines point to the same variant. Check " + model.name + ".", 409);
    used.add(variantId);
    await tx.purchaseInvoiceLine.update({ where: { id: line.id, variantId: null }, data: { variantId } });
    if (!saved.length) {
      await tx.supplierProductMapping.create({ data: {
        supplierId: invoice.supplierId, supplierProductCode: code, variantId, createdById: userId,
      } });
    }
    resolved.set(line.id, variantId);
  }
  return resolved;
}
