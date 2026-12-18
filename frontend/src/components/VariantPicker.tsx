import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { variantLabel } from "../format";
import type { ProductList } from "../types";
import { Field, inputClass } from "./ui";

export default function VariantPicker({ value, onChange }: { value: number | null; onChange: (id: number | null) => void }) {
  const [search, setSearch] = useState("");
  const { data } = useQuery({ queryKey: ["variant-search", search], queryFn: () => api<ProductList>(`/products?pageSize=30&search=${encodeURIComponent(search)}`) });
  const options = (data?.items ?? []).flatMap((product) => product.variants.filter((v) => v.isActive).map((v) => ({ id: v.id, label: `${product.name} - ${variantLabel(v)} (${v.sku})` })));
  return <div className="space-y-3">
    <Field label="Find a product"><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Type a name, brand or SKU" className={inputClass} /></Field>
    <Field label="Product variant"><select required value={value ?? ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)} className={inputClass}><option value="">Choose a variant</option>{options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></Field>
  </div>;
}
