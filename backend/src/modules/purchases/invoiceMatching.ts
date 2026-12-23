type Variant = {
  id: number;
  sku: string;
  colour: string | null;
  colourCode: string | null;
  size: string | null;
  product: { name: string; modelCode: string | null; brand: { name: string } };
};

export const cleanName = (text?: string | null) =>
  (text ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
const modelName = (value: string) =>
  cleanName(value).replace(/\s+(?:CHAIRS?|TABLES?|STOOLS?|BEDS?|SOFAS?|PCS)$/, "");
export function mappingKey(line: {
  supplierProductCode?: string | null | undefined;
  description?: string | null | undefined;
}) {
  const code = line.supplierProductCode?.trim();
  if (code) return code;
  const description = cleanName(line.description);
  return description && description.length <= 110 ? "@NAME:" + description : null;
}

function singleEdit(a: string, b: string) {
  if (a.length < 7 || Math.abs(a.length - b.length) > 1 || a.replace(/\D/g, "") !== b.replace(/\D/g, ""))
    return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + Number(a.length >= b.length)) === b.slice(i + Number(b.length >= a.length));
}

type MatchLine = { supplierProductCode: string | null; description: string | null };

export function invoiceMatcher(
  variants: Variant[],
  mappings: { supplierProductCode: string; variantId: number }[],
) {
  const index = invoiceIndex(mappings);
  variants.forEach(index.add);
  return index.match;
}

// Keep only keys relevant to this invoice. A later page can still introduce
// ambiguity, so do not decide any match until every page has been checked.
export function invoiceIndex(
  mappings: { supplierProductCode: string; variantId: number }[],
  lines?: MatchLine[],
) {
  const known = new Map(mappings.map(m => [m.supplierProductCode, m.variantId]));
  const mapped = new Set(known.values());
  const active = new Set<number>();
  const codes = new Set(lines?.map(l => l.supplierProductCode?.toUpperCase()));
  const labels = new Set(lines?.flatMap(l => [
    cleanName(l.supplierProductCode), cleanName(l.description), modelName(l.description ?? ""),
  ]));
  const similar = new Map<string, string[]>();
  for (const line of lines ?? []) {
    const name = modelName(line.description ?? "");
    if (name.length < 7) continue;
    const digits = name.replace(/\D/g, "");
    similar.set(digits, [...(similar.get(digits) ?? []), name]);
  }
  const sku = new Map<string, number | null>();
  const index = new Map<string, Set<number>>();
  function add(v: Variant) {
    if (mapped.has(v.id)) active.add(v.id);
    const id = v.sku.trim().toUpperCase();
    if (!lines || codes.has(id)) sku.set(id, sku.has(id) ? null : v.id);
    for (const name of [v.product.name, v.product.modelCode]) {
      if (!name) continue;
      for (const colour of new Set(["", v.colour ?? "", v.colourCode ?? ""])) {
        for (const size of new Set(["", v.size ?? ""])) {
          const label = [name, colour, size].filter(Boolean).join(" ");
          for (const value of [label, v.product.brand.name + " " + label]) {
            const key = cleanName(value);
            if (lines && !labels.has(key) &&
                !similar.get(key.replace(/\D/g, ""))?.some(model => singleEdit(model, key))) continue;
            if (!index.has(key)) index.set(key, new Set());
            index.get(key)!.add(v.id);
          }
        }
      }
    }
  }
  function match(line: MatchLine, ocr: boolean) {
    const code = line.supplierProductCode?.toUpperCase();
    const key = mappingKey(line);
    const linked = key && known.get(key);
    const saved = linked && active.has(linked) ? linked : null;
    const exact = code && sku.get(code);
    if (saved && exact && saved !== exact) return { variantId: null, matchClass: "UNMATCHED" as const };
    if (saved || exact)
      return {
        variantId: (saved || exact) as number,
        matchClass: ocr ? ("POSSIBLE" as const) : ("EXACT" as const),
      };
    const label = cleanName(line.description);
    const model = modelName(label);
    let ids = (code && index.get(cleanName(code))) || index.get(label) || index.get(model);
    if (!ids && model.length >= 7) {
      ids = new Set();
      for (const [name, options] of index) {
        if (singleEdit(model, name)) for (const id of options) ids.add(id);
        if (ids.size > 1) break;
      }
    }
    if (ids?.size === 1) return { variantId: [...ids][0]!, matchClass: "POSSIBLE" as const };
    return { variantId: null, matchClass: "UNMATCHED" as const };
  }
  return { add, match };
}
