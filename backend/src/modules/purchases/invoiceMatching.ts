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

export function invoiceMatcher(
  variants: Variant[],
  mappings: { supplierProductCode: string; variantId: number }[],
) {
  const active = new Set(variants.map((v) => v.id));
  const known = new Map(
    mappings.filter((m) => active.has(m.variantId)).map((m) => [m.supplierProductCode, m.variantId]),
  );
  const sku = new Map<string, number | null>();
  const index = new Map<string, Set<number>>();
  for (const v of variants) {
    const id = v.sku.trim().toUpperCase();
    sku.set(id, sku.has(id) ? null : v.id);
    for (const name of [v.product.name, v.product.modelCode]) {
      if (!name) continue;
      for (const colour of ["", v.colour, v.colourCode]) {
        for (const size of ["", v.size]) {
          const label = [name, colour, size].filter(Boolean).join(" ");
          for (const value of [label, v.product.brand.name + " " + label]) {
            const key = cleanName(value);
            if (!index.has(key)) index.set(key, new Set());
            index.get(key)!.add(v.id);
          }
        }
      }
    }
  }
  return (line: { supplierProductCode: string | null; description: string | null }, ocr: boolean) => {
    const code = line.supplierProductCode?.toUpperCase();
    const key = mappingKey(line);
    const saved = key && known.get(key);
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
  };
}
