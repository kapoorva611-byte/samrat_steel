import type { Prisma } from "../../generated/prisma/client.js";

// Called inside the product_variants write lock. Reserve all existing options of
// the affected products and all custom codes in this batch before assigning any.
export async function skuGenerator(
  tx: Prisma.TransactionClient,
  options: { sku?: string | null | undefined }[],
) {
  const reserved = new Set<string>();
  for (const option of options) {
    if (option.sku) reserved.add(option.sku.trim().toUpperCase());
  }
  // A custom code on another product may already use a future product's number.
  // Only fetch these exceptions, not the entire catalogue.
  const exceptions = await tx.$queryRaw<{ sku: string }[]>`
    SELECT upper(trim(sku)) AS sku FROM product_variants
    WHERE upper(trim(sku)) ~ '^SS-[0-9]+-[0-9]+$'
      AND split_part(trim(sku), '-', 2) <> "productId"::text`;
  for (const item of exceptions) reserved.add(item.sku);

  const next = new Map<number, number>();
  return (productId: number, position: number) => {
    let n = Math.max(position, next.get(productId) ?? 1);
    while (reserved.has(`SS-${productId}-${n}`)) n++;
    next.set(productId, n + 1);
    return `SS-${productId}-${n}`;
  };
}
