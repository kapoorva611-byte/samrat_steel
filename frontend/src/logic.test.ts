import { describe, it, expect } from "vitest";
import { quickFillRows, rowKey, rowsToPayload, splitList, blankRow } from "./components/VariantQuickEntry";
import { dimensionsFromJson, dimensionsToPatch, dimensionsToPayload, emptyDimensions } from "./components/DimensionsInput";
import { specsProblem, specsToPatch, specsToPayload } from "./components/SpecsInput";
import { swatchState } from "./components/Swatch";
import { formatDimensions, variantLabel } from "./format";
import { pickImageId, productPhotos, sampleImageId } from "./images";
import type { BrandColour } from "./types";

const palette: BrandColour[] = [
  { id: 1, brandId: 1, code: "23", shortCode: "SRB", name: "Season Rust Brown", swatchHex: "#56453c", sourceNote: null },
  { id: 2, brandId: 1, code: "08", shortCode: null, name: null, swatchHex: null, sourceNote: null },
];

describe("quick fill", () => {
  it("makes one row per colour code and keeps codes as text", () => {
    const rows = quickFillRows({ mode: "codes", colourText: "08, 23, 35, 89", sizeText: "", bulkPrice: "", palette: [], existing: [blankRow()] });
    expect(rows.map((r) => r.colourCode)).toEqual(["08", "23", "35", "89"]);
    expect(rows.every((r) => r.swatchHex === "" && r.colour === "")).toBe(true);
  });
  it("fills the name and swatch only for codes in the brand's colour list", () => {
    const rows = quickFillRows({ mode: "codes", colourText: "23, 35", sizeText: "", bulkPrice: "", palette, existing: [blankRow()] });
    expect(rows[0]).toMatchObject({ colourCode: "23", colour: "Season Rust Brown", swatchHex: "#56453c", remember: false });
    expect(rows[1]).toMatchObject({ colourCode: "35", colour: "", swatchHex: "", remember: true });
  });
  it("never invents a swatch for a known code that has none", () => {
    const rows = quickFillRows({ mode: "codes", colourText: "08", sizeText: "", bulkPrice: "", palette, existing: [blankRow()] });
    expect(rows[0]).toMatchObject({ colourCode: "08", colour: "", swatchHex: "" });
  });
  it("combines colours and sizes, skips duplicates, keeps filled rows, applies the price", () => {
    const first = quickFillRows({ mode: "names", colourText: "Red, Blue", sizeText: "King, Queen", bulkPrice: "850", palette: [], existing: [blankRow()] });
    expect(first).toHaveLength(4);
    expect(first.every((r) => r.listPrice === "850")).toBe(true);
    const again = quickFillRows({ mode: "names", colourText: "red, Green", sizeText: "king", bulkPrice: "", palette: [], existing: first });
    expect(again.map(rowKey)).toEqual([...first.map(rowKey), "green|king"]);
  });
  it("sizes alone make size-only rows (beds, wardrobes)", () => {
    const rows = quickFillRows({ mode: "names", colourText: "", sizeText: "King, Queen, Single", bulkPrice: "", palette: [], existing: [blankRow()] });
    expect(rows.map((r) => r.size)).toEqual(["King", "Queen", "Single"]);
  });
  it("splits and de-duplicates a list", () => {
    expect(splitList(" 8, 23 ,8,, 35 ")).toEqual(["8", "23", "35"]);
  });
});

describe("what gets sent to the server", () => {
  it("leaves out everything that was not typed", () => {
    const [row] = rowsToPayload([{ ...blankRow(), colourCode: " 23 " }], true);
    expect(row.colourCode).toBe("23");
    expect(row.colour).toBeUndefined();
    expect(row.swatchHex).toBeUndefined();
    expect(row.dimensions).toBeUndefined();
    expect(row.rememberColour).toBeUndefined();
  });
  it("remembers a colour only when it has a name or swatch", () => {
    const base = { ...blankRow(), colourCode: "23", remember: true };
    expect(rowsToPayload([base], false)[0].rememberColour).toBeUndefined();
    expect(rowsToPayload([{ ...base, colour: "Brown" }], false)[0].rememberColour).toBe(true);
  });
  it("drops the purchase price for people who cannot see costs", () => {
    const r = { ...blankRow(), purchasePrice: "620" };
    expect(rowsToPayload([r], false)[0].purchasePrice).toBeUndefined();
    expect(rowsToPayload([r], true)[0].purchasePrice).toBe("620");
  });
});

describe("dimensions and specifications", () => {
  it("converts typed text to numbers, and nothing typed to nothing or null", () => {
    const d = { ...emptyDimensions(), width: "613", depth: "610", height: "804" };
    expect(dimensionsToPayload(d)).toEqual({ width: 613, depth: 610, height: 804 });
    expect(dimensionsToPayload(emptyDimensions())).toBeUndefined();
    expect(dimensionsToPatch(emptyDimensions())).toBeNull();
    expect(dimensionsFromJson({ diameter: 950, height: 705 })).toMatchObject({ diameter: "950", height: "705", width: "" });
  });
  it("shows dimensions the way a person reads them", () => {
    expect(formatDimensions({ width: 613, depth: 610, height: 804 })).toBe("W 613 · D 610 · H 804 mm");
    expect(formatDimensions({ diameter: 950, height: 705 })).toBe("Dia 950 · H 705 mm");
    expect(formatDimensions(null)).toBe("");
  });
  it("needs both a label and a value, and ignores empty rows", () => {
    expect(specsProblem([{ label: "Material", value: "" }])).not.toBeNull();
    expect(specsProblem([{ label: "", value: "" }, { label: "Doors", value: "3" }])).toBeNull();
    expect(specsToPayload([{ label: " Doors ", value: " 3 " }, { label: "", value: "" }])).toEqual([{ label: "Doors", value: "3" }]);
    expect(specsToPatch([])).toBeNull();
  });
});

describe("swatches and photos", () => {
  it("keeps approved covers first and never borrows a different variant's photo", () => {
    const draft = { id: 5, importId: 3, revision: "v2", productId: 1, variantId: null, brand: "Oak",
      name: "Chair", modelCode: null, sku: null, page: 2, sheet: null, row: null };
    const cover = { id: 5, variantId: null, kind: "PHOTO" as const, isPrimary: true, position: 1 };
    const blue = { ...cover, id: 6, variantId: 12, isPrimary: false };
    expect(productPhotos([blue, cover], [draft], 12).map((p) => p.thumb)).toEqual([
      "/api/images/6/thumb", "/api/images/5/thumb", "/api/catalogue-imports/3/images/5/preview?size=thumb&revision=v2",
    ]);
    expect(productPhotos([blue], [{ ...draft, variantId: 12 }], 13)).toEqual([]);
    expect(productPhotos([], [draft], 13)[0].pending).toBe(true);
    expect(productPhotos([blue, cover])[0].thumb).toBe("/api/images/5/thumb");
  });
  it("is verified only with a sample, approximate only with a valid colour, otherwise unknown", () => {
    expect(swatchState("#56453c", 9)).toBe("verified");
    expect(swatchState("#56453c", null)).toBe("approximate");
    expect(swatchState("brown", null)).toBe("unknown");
    expect(swatchState(null, null)).toBe("unknown");
  });
  it("never uses a colour sample as a product photo", () => {
    const images = [
      { id: 1, variantId: 5, kind: "COLOUR_SAMPLE" as const, isPrimary: false, position: 0 },
      { id: 2, variantId: null, kind: "PHOTO" as const, isPrimary: true, position: 1 },
    ];
    expect(pickImageId(images, 5)).toBe(2);
    expect(pickImageId([images[0]])).toBeNull();
    expect(sampleImageId(images, 5)).toBe(1);
    expect(sampleImageId(images, 6)).toBeNull();
  });
  it("labels variants with code, name and size", () => {
    expect(variantLabel({ colour: "Season Rust Brown", colourCode: "23", size: "King" })).toBe("Season Rust Brown (23) / King");
    expect(variantLabel({ colour: null, colourCode: "23", size: null })).toBe("Code 23");
    expect(variantLabel({ colour: "Green", size: null })).toBe("Green");
    expect(variantLabel({ colour: null, colourCode: null, size: null })).toBe("Standard");
  });
});
