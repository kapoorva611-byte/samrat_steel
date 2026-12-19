import { useState, type KeyboardEvent } from "react";
import { inputClass, secondaryBtn } from "./ui";
import { blankRow, type VariantRow } from "./variantQuickEntryHelpers";

function splitList(text: string) {
  const seen = new Set<string>();
  return text.split(",").map((item) => item.trim()).filter((item) => {
    const key = item.toLowerCase();
    if (!item || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const keyOf = (row: { colour: string; size: string }) =>
  `${row.colour.trim().toLowerCase()}|${row.size.trim().toLowerCase()}`;
const PRICE_PATTERN = "\\d+(\\.\\d{1,2})?";

export default function VariantQuickEntry({
  rows,
  onChange,
  canSeeCost,
}: {
  rows: VariantRow[];
  onChange: (rows: VariantRow[]) => void;
  canSeeCost: boolean;
}) {
  const [colourText, setColourText] = useState("");
  const [sizeText, setSizeText] = useState("");
  const [bulkPrice, setBulkPrice] = useState("");
  const [advanced, setAdvanced] = useState(false);

  function addRows() {
    const colours = splitList(colourText);
    const sizes = splitList(sizeText);
    if (colours.length === 0 && sizes.length === 0) return;

    const combinations = (colours.length ? colours : [""]).flatMap((colour) =>
      (sizes.length ? sizes : [""]).map((size) => ({ colour, size })),
    );
    const kept = rows.filter((row) => Object.values(row).some((value) => value.trim() !== ""));
    const existing = new Set(kept.map(keyOf));
    const added = combinations
      .filter((combination) => !existing.has(keyOf(combination)))
      .map((combination) => ({ ...blankRow(), ...combination, listPrice: bulkPrice.trim() }));

    onChange([...kept, ...added]);
    setColourText("");
    setSizeText("");
  }

  function applyPriceToAll() {
    onChange(rows.map((row) => ({ ...row, listPrice: bulkPrice.trim() })));
  }

  function update(index: number, field: keyof VariantRow, value: string) {
    onChange(rows.map((row, rowIndex) => rowIndex === index ? { ...row, [field]: value } : row));
  }

  function remove(index: number) {
    const next = rows.filter((_, rowIndex) => rowIndex !== index);
    onChange(next.length ? next : [blankRow()]);
  }

  function onEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      addRows();
    }
  }

  return <div className="space-y-5">
    <div className="rounded-lg bg-gray-50 p-4">
      <p className="text-sm font-medium text-gray-800">Quick fill</p>
      <p className="mb-3 text-sm text-gray-500">Type colours (and sizes, if any) separated by commas, then press Add rows.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <input value={colourText} onChange={(event) => setColourText(event.target.value)} onKeyDown={onEnter} placeholder="Colours: Red, Blue, Green" aria-label="Colours" className={inputClass}/>
        <input value={sizeText} onChange={(event) => setSizeText(event.target.value)} onKeyDown={onEnter} placeholder="Sizes (optional)" aria-label="Sizes" className={inputClass}/>
        <div className="flex items-end"><button type="button" onClick={addRows} className={secondaryBtn}>Add rows</button></div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <input value={bulkPrice} onChange={(event) => setBulkPrice(event.target.value)} inputMode="decimal" placeholder="Price for all (₹)" aria-label="Price for all rows" className="w-44 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"/>
        <button type="button" onClick={applyPriceToAll} className={secondaryBtn}>Apply to all rows</button>
      </div>
    </div>
    <div className="space-y-3">
      {rows.map((row, index) => <div key={index} className="rounded-lg border border-gray-200 p-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
          <input value={row.colour} onChange={(event) => update(index, "colour", event.target.value)} placeholder="Colour" aria-label="Colour" className={inputClass}/>
          <input value={row.size} onChange={(event) => update(index, "size", event.target.value)} placeholder="Size" aria-label="Size" className={inputClass}/>
          <input value={row.listPrice} onChange={(event) => update(index, "listPrice", event.target.value)} inputMode="decimal" pattern={PRICE_PATTERN} title="Like 850 or 850.50" placeholder="Price (₹)" aria-label="Selling price" className={inputClass}/>
          <button type="button" onClick={() => remove(index)} className="self-end pb-2 text-sm text-red-600 hover:underline">Remove</button>
        </div>
        {advanced && <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
          <input value={row.sku} onChange={(event) => update(index, "sku", event.target.value)} placeholder="SKU (auto if empty)" aria-label="SKU" className={inputClass}/>
          <input value={row.reorderLevel} onChange={(event) => update(index, "reorderLevel", event.target.value)} type="number" min="0" step="1" placeholder="Warn below" aria-label="Warn when stock is below" className={inputClass}/>
          {canSeeCost && <input value={row.purchasePrice} onChange={(event) => update(index, "purchasePrice", event.target.value)} inputMode="decimal" pattern={PRICE_PATTERN} title="Like 620 or 620.50" placeholder="Purchase price (₹)" aria-label="Purchase price" className={inputClass}/>}
        </div>}
      </div>)}
    </div>
    <div className="flex flex-wrap items-center gap-4">
      <button type="button" onClick={() => onChange([...rows, blankRow()])} className={secondaryBtn}>Add one more row</button>
      <label className="flex items-center gap-2 text-sm text-gray-600"><input type="checkbox" checked={advanced} onChange={(event) => setAdvanced(event.target.checked)}/>Show SKU, reorder level{canSeeCost ? " and purchase price" : ""}</label>
    </div>
  </div>;
}
