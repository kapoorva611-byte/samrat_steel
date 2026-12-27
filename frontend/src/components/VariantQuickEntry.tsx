import { useAuth } from "../auth";
import { useText } from "../language";
import { useState, type KeyboardEvent } from "react";
import type { BrandColour } from "../types";
import DimensionsInput, { dimensionsToPayload, emptyDimensions, type DimensionsForm } from "./DimensionsInput";
import Swatch from "./Swatch";
import { Field, inputClass, secondaryBtn } from "./ui";

export type VariantRow = {
  colourCode: string; // the manufacturer's code, kept as text ("08" stays "08")
  colour: string; // the colour name
  swatchHex: string; // an approximate swatch (never a verified colour)
  size: string; // size or configuration, for example King or 3D
  listPrice: string;
  purchasePrice: string;
  sku: string;
  reorderLevel: string;
  remember: boolean; // remember this colour in the brand's colour list
  dims: DimensionsForm;
};

export const blankRow = (): VariantRow => ({
  colourCode: "",
  colour: "",
  swatchHex: "",
  size: "",
  listPrice: "",
  purchasePrice: "",
  sku: "",
  reorderLevel: "",
  remember: false,
  dims: emptyDimensions(),
});

const isBlank = (r: VariantRow) =>
  !r.colourCode.trim() &&
  !r.colour.trim() &&
  !r.swatchHex.trim() &&
  !r.size.trim() &&
  !r.listPrice.trim() &&
  !r.purchasePrice.trim() &&
  !r.sku.trim() &&
  !r.reorderLevel.trim() &&
  Object.values(r.dims).every((v) => !v.trim());

export function rowsToPayload(rows: VariantRow[], includeCost: boolean) {
  return rows.map((r) => ({
    colourCode: r.colourCode.trim() || undefined,
    colour: r.colour.trim() || undefined,
    swatchHex: r.swatchHex.trim() || undefined,
    size: r.size.trim() || undefined,
    sku: r.sku.trim() || undefined,
    listPrice: r.listPrice.trim() || undefined,
    purchasePrice: includeCost ? r.purchasePrice.trim() || undefined : undefined,
    reorderLevel: r.reorderLevel.trim() ? Number(r.reorderLevel) : undefined,
    dimensions: dimensionsToPayload(r.dims),
    rememberColour: r.remember && r.colourCode.trim() && (r.colour.trim() || r.swatchHex.trim()) ? true : undefined,
  }));
}

export function splitList(text: string) {
  const seen = new Set<string>();
  return text
    .split(",")
    .map((s) => s.trim())
    .filter((s) => {
      const key = s.toLowerCase();
      if (!s || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

// Two rows are the same variant when their colour (code first, else name) and size match
export const rowKey = (r: { colourCode: string; colour: string; size: string }) =>
  `${(r.colourCode.trim() || r.colour.trim()).toLowerCase()}|${r.size.trim().toLowerCase()}`;

// Turns "23, 27, 35" (and optional sizes) into new rows.
// A code found in the brand's colour list gets its name and swatch filled in. Nothing is guessed.
export function quickFillRows(input: {
  mode: "codes" | "names";
  colourText: string;
  sizeText: string;
  bulkPrice: string;
  palette: BrandColour[];
  existing: VariantRow[];
}): VariantRow[] {
  const colours = splitList(input.colourText);
  const sizes = splitList(input.sizeText);
  if (colours.length === 0 && sizes.length === 0) return input.existing;

  const kept = input.existing.filter((r) => !isBlank(r));
  const have = new Set(kept.map(rowKey));
  const fresh: VariantRow[] = [];

  for (const token of colours.length ? colours : [""]) {
    for (const size of sizes.length ? sizes : [""]) {
      const match =
        input.mode === "codes" && token
          ? input.palette.find((p) => p.code.toLowerCase() === token.toLowerCase())
          : undefined;
      const row: VariantRow = {
        ...blankRow(),
        colourCode: input.mode === "codes" ? token : "",
        colour: input.mode === "names" ? token : match?.name ?? "",
        swatchHex: match?.swatchHex ?? "",
        size,
        listPrice: input.bulkPrice.trim(),
        remember: input.mode === "codes" && Boolean(token) && !match,
      };
      if (!have.has(rowKey(row))) {
        have.add(rowKey(row));
        fresh.push(row);
      }
    }
  }
  return [...kept, ...fresh];
}

const PRICE_PATTERN = "\\d+(\\.\\d{1,2})?";

export default function VariantQuickEntry({
  rows,
  onChange,
  canSeeCost,
  palette,
}: {
  rows: VariantRow[];
  onChange: (rows: VariantRow[]) => void;
  canSeeCost: boolean;
  palette: BrandColour[];
}) {
  const tr = useText();
  const {canPrice}=useAuth();
  const [mode, setMode] = useState<"codes" | "names">("codes");
  const [colourText, setColourText] = useState("");
  const [sizeText, setSizeText] = useState("");
  const [bulkPrice, setBulkPrice] = useState("");
  const [selected, setSelected] = useState<number | null>(null);

  function addRows() {
    onChange(quickFillRows({ mode, colourText, sizeText, bulkPrice, palette, existing: rows }));
    setColourText("");
    setSizeText("");
    setSelected(null);
  }

  function onEnter(e: KeyboardEvent) {
    if (e.key === "Enter") {
      e.preventDefault();
      addRows();
    }
  }

  const set = (index: number, patch: Partial<VariantRow>) =>
    onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));

  function remove(index: number) {
    const next = rows.filter((_, i) => i !== index);
    onChange(next.length ? next : [blankRow()]);
    setSelected(null);
  }

  const row = selected !== null ? rows[selected] : undefined;
  const paletteMatch =
    row && row.colourCode.trim()
      ? palette.find((p) => p.code.toLowerCase() === row.colourCode.trim().toLowerCase())
      : undefined;
  const canFill = Boolean(paletteMatch && !row?.colour.trim() && !row?.swatchHex.trim());

  return (
    <div className="space-y-5">
      <div className="rounded-lg bg-gray-50 p-4">
        <div className="mb-2 flex items-center justify-between gap-3">
          <p className="text-sm font-medium text-gray-800">Quick fill</p>
          <div className="inline-flex overflow-hidden rounded-md border border-gray-300 text-xs">
            {(["codes", "names"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`px-3 py-1 ${mode === m ? "bg-green-700 text-white" : "bg-white text-gray-700"}`}
              >
                {m === "codes" ? tr("Colour codes") : tr("Colour names")}
              </button>
            ))}
          </div>
        </div>
        <p className="mb-3 text-sm text-gray-500">
          {mode === "codes"
            ? "Type the manufacturer's colour codes, separated by commas. Known codes fill in their name and swatch."
            : "Type colour names, separated by commas. Use this when the catalogue has no codes."}
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          <input
            value={colourText}
            onChange={(e) => setColourText(e.target.value)}
            onKeyDown={onEnter}
            placeholder={mode === "codes" ? "Codes: 8, 23, 35, 89" : "Names: Red, Blue, Green"}
            aria-label={mode === "codes" ? tr("Colour codes") : tr("Colour names")}
            className={inputClass}
          />
          <input
            value={sizeText}
            onChange={(e) => setSizeText(e.target.value)}
            onKeyDown={onEnter}
            placeholder="Sizes or configurations (optional)"
            aria-label={tr("Sizes or configurations")}
            className={inputClass}
          />
          <div className="flex items-end">
            <button type="button" onClick={addRows} className={secondaryBtn}>
              {tr("Add")}
            </button>
          </div>
        </div>
        {canPrice && <div className="mt-3 flex flex-wrap items-center gap-3">
          <input
            value={bulkPrice}
            onChange={(e) => setBulkPrice(e.target.value)}
            inputMode="decimal"
            placeholder="Price for all (₹)"
            aria-label="Price for all variants"
            className="w-44 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
          />
          <button
            type="button"
            onClick={() => onChange(rows.map((r) => ({ ...r, listPrice: bulkPrice.trim() })))}
            className={secondaryBtn}
          >
            {tr("Apply to all")}
          </button>
        </div>}
      </div>

      <div className="flex flex-wrap gap-3">
        {rows.map((r, i) => {
          const title = r.colourCode.trim() || r.colour.trim() || "No colour";
          const sub = r.colourCode.trim() && r.colour.trim() ? r.colour.trim() : "";
          return (
            <button
              key={i}
              type="button"
              onClick={() => setSelected(selected === i ? null : i)}
              aria-pressed={selected === i}
              className={`flex w-28 flex-col items-center gap-1 rounded-lg border p-2 text-center ${
                selected === i ? "border-green-700 bg-green-50" : "border-gray-200 bg-white hover:bg-gray-50"
              }`}
            >
              <Swatch code={r.colourCode.trim() || null} hex={r.swatchHex} name={r.colour.trim() || null} size="lg" />
              <span className="w-full truncate text-sm font-semibold text-gray-900">{title}</span>
              {sub && <span className="w-full truncate text-xs text-gray-600">{sub}</span>}
              {r.size.trim() && <span className="w-full truncate text-xs text-gray-500">{r.size.trim()}</span>}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => {
            onChange([...rows, blankRow()]);
            setSelected(rows.length);
          }}
          className="flex w-28 items-center justify-center rounded-lg border border-dashed border-gray-300 p-2 text-sm text-gray-600 hover:bg-gray-50"
        >
          + One more
        </button>
      </div>

      {row && selected !== null && (
        <div
          className="space-y-4 rounded-lg border border-green-700 p-4"
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") e.preventDefault();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Colour code (as printed)">
              <input
                value={row.colourCode}
                onChange={(e) => set(selected, { colourCode: e.target.value })}
                placeholder="For example 23"
                className={inputClass}
              />
            </Field>
            <Field label="Colour name (optional)">
              <input
                value={row.colour}
                onChange={(e) => set(selected, { colour: e.target.value })}
                className={inputClass}
              />
            </Field>
            <Field label="Size or configuration (optional)">
              <input
                value={row.size}
                onChange={(e) => set(selected, { size: e.target.value })}
                placeholder="King, 3D, 2 seater"
                className={inputClass}
              />
            </Field>
          </div>

          {canFill && paletteMatch && (
            <button
              type="button"
              onClick={() =>
                set(selected, { colour: paletteMatch.name ?? "", swatchHex: paletteMatch.swatchHex ?? "", remember: false })
              }
              className={secondaryBtn}
            >
              Fill from this brand's colour list
              {paletteMatch.name ? ` (${paletteMatch.name})` : ""}
            </button>
          )}

          <div>
            <p className="text-sm font-medium text-gray-700">Approximate swatch (optional)</p>
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <input
                type="color"
                aria-label="Pick an approximate swatch colour"
                value={/^#[0-9a-f]{6}$/i.test(row.swatchHex) ? row.swatchHex : "#cccccc"}
                onChange={(e) => set(selected, { swatchHex: e.target.value })}
                className="h-9 w-12 cursor-pointer rounded border border-gray-300 bg-white p-1"
              />
              <input
                value={row.swatchHex}
                onChange={(e) => set(selected, { swatchHex: e.target.value })}
                placeholder="#aabbcc"
                pattern="#[0-9a-fA-F]{6}"
                aria-label="Swatch colour value"
                className="w-32 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              />
              <button type="button" onClick={() => set(selected, { swatchHex: "" })} className="text-sm text-gray-600 hover:underline">
                No swatch
              </button>
            </div>
            <p className="mt-1 text-xs text-gray-500">
              A chosen swatch is only an approximation. Upload the manufacturer's colour sample after saving to mark it verified.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            {canPrice && <Field label="Selling price (₹)">
              <input
                inputMode="decimal"
                pattern={PRICE_PATTERN}
                title="Like 850 or 850.50"
                value={row.listPrice}
                onChange={(e) => set(selected, { listPrice: e.target.value })}
                className={inputClass}
              />
            </Field>}
          </div>

          {row.colourCode.trim() && (
            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                checked={row.remember}
                onChange={(e) => set(selected, { remember: e.target.checked })}
              />
              Remember this colour (code, name and swatch) for the brand
            </label>
          )}

          <details>
            <summary className="cursor-pointer text-sm text-green-700">More for this variant</summary>
            <div className="mt-3 space-y-3">
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Custom SKU (optional)">
                  <input placeholder={tr("Automatic SKU")} maxLength={60} value={row.sku} onChange={(e) => set(selected, { sku: e.target.value })} className={inputClass} />
                </Field>
                <Field label="Warn when stock is below">
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={row.reorderLevel}
                    onChange={(e) => set(selected, { reorderLevel: e.target.value })}
                    className={inputClass}
                  />
                </Field>
                {canPrice && canSeeCost && (
                  <Field label="Purchase price (₹)">
                    <input
                      inputMode="decimal"
                      pattern={PRICE_PATTERN}
                      title="Like 620 or 620.50"
                      value={row.purchasePrice}
                      onChange={(e) => set(selected, { purchasePrice: e.target.value })}
                      className={inputClass}
                    />
                  </Field>
                )}
              </div>
              <div>
                <p className="mb-1 text-sm font-medium text-gray-700">Dimensions of this size (only if they differ from the model)</p>
                <DimensionsInput compact value={row.dims} onChange={(dims) => set(selected, { dims })} />
              </div>
            </div>
          </details>

          <div className="flex gap-4">
            <button type="button" onClick={() => setSelected(null)} className={secondaryBtn}>
              {tr("Done")}
            </button>
            <button type="button" onClick={() => remove(selected)} className="text-sm text-red-600 hover:underline">
              Remove this variant
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
