export type ImageMatchConfidence = "HIGH" | "MEDIUM" | "LOW";
export type ImageMatchCandidate = {
  productId: number;
  productName: string;
  manufacturer: string;
  category: string;
  modelCode?: string | null;
  variantId?: number;
  sku?: string | null;
  colourCode?: string | null;
};
export type ImageIdentifiers = {
  modelCode?: string | null;
  sku?: string | null;
  colourCode?: string | null;
  productName?: string | null;
  manufacturer?: string | null;
  category?: string | null;
  layoutNearbyText?: string | null;
  visualSimilarity?: number | null;
};
export type ImageMatch = {
  productId: number | null;
  variantId: number | null;
  confidence: ImageMatchConfidence;
  evidence: string[];
};

const norm = (value?: string | null) => (value ?? "").trim().toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const has = (text: string, needle?: string | null) => Boolean(norm(needle) && norm(text).includes(norm(needle)));

/** Identifiers and document context may establish a proposed match. Visual similarity is recorded nowhere here by design. */
export function matchCatalogueImage(image: ImageIdentifiers, candidates: ImageMatchCandidate[]): ImageMatch {
  const exact = (pick: (c: ImageMatchCandidate) => string | null | undefined, value: string | null | undefined) => {
    if (!norm(value)) return [];
    return candidates.filter((candidate) => norm(pick(candidate)) === norm(value));
  };
  const model = exact((c) => c.modelCode, image.modelCode);
  const modelProducts = [...new Map(model.map((candidate) => [candidate.productId, candidate])).values()];
  if (modelProducts.length === 1) return { productId: modelProducts[0]!.productId, variantId: null, confidence: "HIGH", evidence: ["Exact manufacturer model code"] };
  const sku = exact((c) => c.sku, image.sku);
  if (sku.length === 1) return { productId: sku[0]!.productId, variantId: sku[0]!.variantId ?? null, confidence: "HIGH", evidence: ["Exact variant code/SKU"] };
  const modelColour = candidates.filter((c) => norm(c.modelCode) === norm(image.modelCode) && norm(c.colourCode) === norm(image.colourCode) && norm(image.modelCode) && norm(image.colourCode));
  const modelColourProducts = [...new Map(modelColour.map((candidate) => [candidate.productId, candidate])).values()];
  if (modelColourProducts.length === 1) {
    const variants = new Set(modelColour.filter((candidate) => candidate.variantId !== undefined).map((candidate) => candidate.variantId));
    return { productId: modelColourProducts[0]!.productId, variantId: variants.size === 1 ? [...variants][0]! : null, confidence: "HIGH", evidence: ["Exact model code and colour code"] };
  }
  const named = candidates.filter((c) => has(image.productName ?? "", c.productName) || has(c.productName, image.productName));
  const contextual = named.filter((c) => norm(c.manufacturer) === norm(image.manufacturer) && norm(c.category) === norm(image.category));
  if (contextual.length === 1) return { productId: contextual[0]!.productId, variantId: null, confidence: "MEDIUM", evidence: ["Product name, manufacturer and category"] };
  const nearby = candidates.filter((c) => has(image.layoutNearbyText ?? "", c.modelCode) || has(image.layoutNearbyText ?? "", c.productName));
  if (nearby.length === 1) return { productId: nearby[0]!.productId, variantId: null, confidence: "MEDIUM", evidence: ["Document layout/proximity to product description"] };
  // Visual similarity is never a product identity signal. Low confidence stays unassigned for manual review.
  return { productId: null, variantId: null, confidence: "LOW", evidence: candidates.length > 1 ? ["Ambiguous identifiers; manual reassignment required"] : ["No reliable identifier match"] };
}

export function matchCatalogueImageFromText(text: string, candidates: ImageMatchCandidate[]): ImageMatch {
  const models = [...new Set(candidates.map((candidate) => candidate.modelCode).filter((value): value is string => Boolean(value && has(text, value))))];
  const skus = [...new Set(candidates.map((candidate) => candidate.sku).filter((value): value is string => Boolean(value && has(text, value))))];
  const modelCode = models.length === 1 ? models[0] : undefined;
  const sku = skus.length === 1 ? skus[0] : undefined;
  const modelCandidates = modelCode ? candidates.filter((candidate) => norm(candidate.modelCode) === norm(modelCode)) : [];
  const colours = [...new Set(modelCandidates.map((candidate) => candidate.colourCode).filter((value): value is string => Boolean(value && has(text, value))))];
  return matchCatalogueImage({ modelCode: modelCode ?? null, sku: sku ?? null, colourCode: colours.length === 1 ? colours[0]! : null, layoutNearbyText: text }, candidates);
}
