import { expect, it } from "vitest";
import type { ImportLine } from "./pages/PurchasesPage";
import { newItems, withBrand } from "./invoiceBrand";
import { initialChoices } from "./components/CatalogueUpdate";

const line: ImportLine = {
  id: 1,
  rowNumber: 1,
  rawText: "Chair",
  lineType: "STOCK",
  matchClass: "UNMATCHED",
  variantId: null,
  description: "Chair",
  supplierProductCode: null,
  quantity: 3,
  unitCost: "275",
  lineSubtotal: null,
  taxRate: null,
  taxAmount: null,
  discountAmount: null,
  lineTotal: null,
  variant: null,
};
const model = { name: "Pine Chair", modelCode: "PC", size: "S", colour: "Red", brand: "", category: "Seats" };

it("applies the brand to unmatched items including models already being edited", () => {
  const edited = { ...line, id: 2, reviewedData: { newModel: model, sellingPrice: "395" } };
  const eligible = newItems([
    line,
    edited,
    { ...line, reviewedData: { skipped: true } },
    { ...line, lineType: "CHARGE" },
    { ...line, matchClass: "EXACT", variantId: 9 },
    { ...line, matchClass: "POSSIBLE", variantId: 8 },
  ]);
  expect(eligible.map((l) => l.id)).toEqual([1, 2]);
  expect(withBrand(edited, " Top ", "Other").reviewedData).toEqual({
    newModel: { ...model, brand: "Top" },
    sellingPrice: "395",
  });
  expect(withBrand(line, "Top", "Other").reviewedData?.newModel).toMatchObject({
    name: "Chair",
    category: "Other",
    brand: "Top",
  });
});
it("keeps mixed brands unless replacement was explicitly chosen", () => {
  const edited = { ...line, reviewedData: { newModel: { ...model, brand: "Other" } } };
  expect(withBrand(edited, "Top", "").reviewedData?.newModel?.brand).toBe("Other");
  expect(withBrand(edited, "Top", "", true).reviewedData?.newModel?.brand).toBe("Top");
});
it("suggests only missing catalogue fields, never an existing stock colour or an overwrite", () => {
  const info = {
    productId: 1,
    changes: {
      name: "Invoice name",
      category: "Uncategorised",
      description: "Verified",
      modelCode: null,
      specifications: [],
    },
    assignment: { sku: "SS-1-1", choices: [0, 1] },
    overwrite: ["name"],
  };
  expect(initialChoices(info, false).overwrite).toEqual(["category", "modelCode", "specifications"]);
  expect(initialChoices(info, false).assignOption).toBeUndefined();
  expect(initialChoices({ ...info, assignOption: 0 }, true)).toMatchObject({
    overwrite: ["name"],
    assignOption: 0,
  });
});
