import type { Dimensions } from "../types";
import { inputClass } from "./ui";

export type DimensionsForm = {
  height: string;
  width: string;
  depth: string;
  length: string;
  diameter: string;
  seatHeight: string;
};

export const emptyDimensions = (): DimensionsForm => ({
  height: "",
  width: "",
  depth: "",
  length: "",
  diameter: "",
  seatHeight: "",
});

const KEYS = ["height", "width", "depth", "length", "diameter", "seatHeight"] as const;

export function dimensionsFromJson(d: Dimensions | null | undefined): DimensionsForm {
  const form = emptyDimensions();
  if (d) for (const key of KEYS) form[key] = d[key] ? String(d[key]) : "";
  return form;
}

// For creating: nothing typed means "send nothing"
export function dimensionsToPayload(f: DimensionsForm): Dimensions | undefined {
  const out: Dimensions = {};
  for (const key of KEYS) {
    const text = f[key].trim();
    if (text) out[key] = Number(text);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

// For editing: nothing typed means "clear it"
export function dimensionsToPatch(f: DimensionsForm): Dimensions | null {
  return dimensionsToPayload(f) ?? null;
}

const LABELS: Record<(typeof KEYS)[number], string> = {
  height: "Height",
  width: "Width",
  depth: "Depth",
  length: "Length",
  diameter: "Diameter",
  seatHeight: "Seat height",
};

export default function DimensionsInput({
  value,
  onChange,
  compact = false,
}: {
  value: DimensionsForm;
  onChange: (next: DimensionsForm) => void;
  compact?: boolean;
}) {
  return (
    <div className={`grid grid-cols-2 gap-2 ${compact ? "sm:grid-cols-3" : "sm:grid-cols-6"}`}>
      {KEYS.map((key) => (
        <label key={key} className="block text-xs font-medium text-gray-600">
          {LABELS[key]} (mm)
          <input
            type="number"
            min="1"
            step="1"
            inputMode="numeric"
            value={value[key]}
            onChange={(e) => onChange({ ...value, [key]: e.target.value })}
            className={inputClass}
          />
        </label>
      ))}
    </div>
  );
}
