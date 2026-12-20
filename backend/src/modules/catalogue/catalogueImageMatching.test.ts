import { describe, expect, it } from "vitest";
import { matchCatalogueImage, matchCatalogueImageFromText, type ImageMatchCandidate } from "./catalogueImageMatching.js";

const candidate: ImageMatchCandidate = {
  productId: 8, productName: "Steel Chair", manufacturer: "Samrat", category: "Chairs",
  modelCode: "CH-10", variantId: 22, sku: "CH-10-BLK", colourCode: "BK",
};

describe("catalogue image matching", () => {
  it("uses exact model code as a high confidence product match", () => {
    expect(matchCatalogueImage({ modelCode: "CH-10" }, [candidate])).toMatchObject({ productId: 8, variantId: null, confidence: "HIGH" });
  });
  it("uses exact SKU as a high confidence variant match", () => {
    expect(matchCatalogueImage({ sku: "CH-10-BLK" }, [candidate])).toMatchObject({ productId: 8, variantId: 22, confidence: "HIGH" });
  });
  it("finds a model identifier in nearby document text", () => {
    expect(matchCatalogueImageFromText("CH-10 product image", [candidate])).toMatchObject({ productId: 8, confidence: "HIGH" });
  });
  it("does not assign using visual similarity alone", () => {
    expect(matchCatalogueImage({ visualSimilarity: 0.99 }, [candidate])).toMatchObject({ productId: null, variantId: null, confidence: "LOW" });
  });
  it("leaves ambiguous identifiers unassigned", () => {
    const duplicate = { ...candidate, productId: 9 };
    expect(matchCatalogueImage({ modelCode: "CH-10" }, [candidate, duplicate])).toMatchObject({ productId: null, confidence: "LOW" });
  });
});
