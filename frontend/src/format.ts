export function variantLabel(v: { colour: string | null; size: string | null }) {
  return [v.colour, v.size].filter(Boolean).join(" / ") || "Standard";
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
