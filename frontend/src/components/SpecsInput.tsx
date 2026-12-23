import { useText } from "../language";
import type { Spec } from "../types";
import { secondaryBtn } from "./ui";

export type SpecRow = { label: string; value: string };

export const specsFromJson = (s: Spec[] | null | undefined): SpecRow[] => Array.isArray(s) ? s.map(x => ({ label: x.label, value: x.value })) : s && typeof s === "object" && "sourceText" in s ? [{ label: "Details", value: String((s as {sourceText: string}).sourceText) }] : [];

// A row needs both a label and a value. Rows left completely empty are ignored.
export function specsProblem(rows: SpecRow[]): string | null {
  const half = rows.some((r) => Boolean(r.label.trim()) !== Boolean(r.value.trim()));
  return half ? "Each specification needs both a label and a value (or clear the row)." : null;
}

const filled = (rows: SpecRow[]) =>
  rows.filter((r) => r.label.trim() && r.value.trim()).map((r) => ({ label: r.label.trim(), value: r.value.trim() }));

export function specsToPayload(rows: SpecRow[]): Spec[] | undefined {
  const list = filled(rows);
  return list.length > 0 ? list : undefined;
}

export function specsToPatch(rows: SpecRow[]): Spec[] | null {
  return specsToPayload(rows) ?? null;
}

// Only suggestions for the label box. Staff can type any label.
const SUGGESTIONS = ["Material", "Finish", "Range", "Doors", "Shelves", "Drawers", "Mattress size", "Capacity", "Warranty"];

export default function SpecsInput({ rows, onChange }: { rows: SpecRow[]; onChange: (rows: SpecRow[]) => void }) {
  const tr = useText();
  const update = (index: number, field: keyof SpecRow, text: string) =>
    onChange(rows.map((r, i) => (i === index ? { ...r, [field]: text } : r)));

  return (
    <div className="space-y-2">
      <datalist id="spec-labels">
        {SUGGESTIONS.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>

      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-[1fr_1.5fr_auto] items-center gap-2">
          <input
            list="spec-labels"
            value={r.label}
            onChange={(e) => update(i, "label", e.target.value)}
            placeholder="Label (e.g. Material)"
            aria-label="Specification label"
            className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
          />
          <input
            value={r.value}
            onChange={(e) => update(i, "value", e.target.value)}
            placeholder="Value"
            aria-label="Specification value"
            className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
          />
          <button
            type="button"
            onClick={() => onChange(rows.filter((_, idx) => idx !== i))}
            className="text-sm text-red-600 hover:underline"
          >
            {tr("Remove")}
          </button>
        </div>
      ))}

      <button type="button" onClick={() => onChange([...rows, { label: "", value: "" }])} className={secondaryBtn}>
        Add a specification
      </button>
    </div>
  );
}
