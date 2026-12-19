import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { useGodowns } from "../hooks";
import { variantLabel } from "../format";
import type { StockLevel } from "../types";
import { Card, ErrorText, Loading, PageHeader, inputClass } from "../components/ui";

export default function StockPage() {
  const godowns = useGodowns(); const [godownId, setGodownId] = useState(""); const [search, setSearch] = useState("");
  const { data = [], isLoading, error } = useQuery({ queryKey: ["stock-levels"], queryFn: () => api<StockLevel[]>("/stock/levels") });
  const rows = data.filter((l) => { if (godownId && String(l.godownId) !== godownId) return false; const text = search.trim().toLowerCase(); return !text || l.variant.product.name.toLowerCase().includes(text) || l.variant.sku.toLowerCase().includes(text); });
  return <div><PageHeader title="Stock by godown"/><Card className="mb-4"><div className="grid gap-3 sm:grid-cols-2"><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search product or SKU" className={inputClass}/><select value={godownId} onChange={(e) => setGodownId(e.target.value)} className={inputClass}><option value="">All godowns</option>{godowns.data?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div></Card>
    {isLoading && <Loading/>}<ErrorText error={error}/><Card><div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-gray-500"><tr><th className="pb-2">Product</th><th className="pb-2">Variant</th><th className="pb-2">SKU</th><th className="pb-2">Godown</th><th className="pb-2 text-right">Quantity</th></tr></thead><tbody>{rows.map((l) => <tr key={`${l.variantId}-${l.godownId}`} className="border-t"><td className="py-2 font-medium">{l.variant.product.name}</td><td className="py-2">{variantLabel(l.variant)}</td><td className="py-2">{l.variant.sku}</td><td className="py-2">{l.godown.name}</td><td className={`py-2 text-right font-medium ${l.quantity === 0 ? "text-gray-400" : ""}`}>{l.quantity}</td></tr>)}{rows.length === 0 && !isLoading && <tr><td colSpan={5} className="py-6 text-center text-gray-500">No stock records yet. Receive some stock first.</td></tr>}</tbody></table></div></Card>
  </div>;
}
