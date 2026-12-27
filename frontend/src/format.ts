import type { Dimensions } from "./types";

export function variantLabel(v: { colour: string | null; colourCode?: string | null; size: string | null }) {
  const colour = v.colour
    ? `${v.colour}${v.colourCode ? ` (${v.colourCode})` : ""}`
    : v.colourCode
      ? `Code ${v.colourCode}`
      : "";
  return [colour, v.size].filter(Boolean).join(" / ") || "Standard";
}

export function formatDimensions(dimensions: Dimensions | null | undefined) {
  if (!dimensions) return "";
  const labels: [keyof Dimensions, string][] = dimensions.diameter !== undefined
    ? [["diameter", "Dia"], ["height", "H"], ["seatHeight", "Seat H"]]
    : [["width", "W"], ["depth", "D"], ["height", "H"], ["length", "L"], ["seatHeight", "Seat H"]];
  const parts = labels.flatMap(([key, label]) => {
    const value = dimensions[key];
    return typeof value === "number" ? [`${label} ${value}`] : [];
  });
  return parts.length ? `${parts.join(" · ")} mm` : "";
}

export function formatDate(iso: string) {
  return new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

// For display only. Never do money maths with this.
export function formatMoney(value: string | null) {
  if (value === null) return "Price not set";
  return "₹" + Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2 });
}

export function formatReason(reason: string) {
  return reason.replaceAll("_", " ").toLowerCase();
}

export const validRupees = (value: string) => /^\d{1,10}(\.\d{1,2})?$/.test(value);
