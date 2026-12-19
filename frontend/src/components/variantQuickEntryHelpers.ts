export type VariantRow = {
  colour: string;
  size: string;
  listPrice: string;
  purchasePrice: string;
  sku: string;
  reorderLevel: string;
};

export const blankRow = (): VariantRow => ({
  colour: "",
  size: "",
  listPrice: "",
  purchasePrice: "",
  sku: "",
  reorderLevel: "",
});

export function rowsToPayload(rows: VariantRow[], includeCost: boolean) {
  return rows.map((row) => ({
    colour: row.colour.trim() || undefined,
    size: row.size.trim() || undefined,
    sku: row.sku.trim() || undefined,
    listPrice: row.listPrice.trim() || undefined,
    purchasePrice: includeCost ? row.purchasePrice.trim() || undefined : undefined,
    reorderLevel: row.reorderLevel.trim() ? Number(row.reorderLevel) : undefined,
  }));
}
