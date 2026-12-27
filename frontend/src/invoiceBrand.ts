import type { ImportLine } from "./pages/PurchasesPage";

export function newItems(lines: ImportLine[]) {
  return lines.filter(
    (line) =>
      line.lineType === "STOCK" &&
      !line.reviewedData?.skipped &&
      !line.variantId &&
      line.matchClass === "UNMATCHED",
  );
}

export function withBrand(
  line: ImportLine,
  brand: string,
  category: string,
  replace = false,
): Partial<ImportLine> {
  const current = line.reviewedData?.newModel;
  const newModel = {
    name: line.description || line.supplierProductCode || "",
    modelCode: "",
    colour: "",
    size: "",
    ...current,
    brand: (!replace && current?.brand.trim()) || brand.trim(),
    category: current?.category.trim() || category.trim(),
  };
  return {
    reviewedData: { ...line.reviewedData, newModel },
    matchClass: "UNMATCHED",
    variantId: null,
    variant: null,
  };
}
