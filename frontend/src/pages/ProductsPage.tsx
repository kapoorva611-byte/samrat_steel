import { useState } from "react";
import { Link } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { useAuth } from "../auth";
import { useBrands, useCategories } from "../hooks";
import { formatMoney, variantLabel } from "../format";
import type { ProductList } from "../types";
import { Card, ErrorText, Loading, PageHeader, inputClass, primaryBtn, secondaryBtn } from "../components/ui";

export default function ProductsPage() {
  const { can } = useAuth();
  const brands = useBrands(); const categories = useCategories();
  const [search, setSearch] = useState(""); const [brandId, setBrandId] = useState(""); const [categoryId, setCategoryId] = useState(""); const [page, setPage] = useState(1);
  const params = new URLSearchParams({ page: String(page), pageSize: "20" });
  if (search.trim()) params.set("search", search.trim()); if (brandId) params.set("brandId", brandId); if (categoryId) params.set("categoryId", categoryId);
  const { data, isLoading, error } = useQuery({ queryKey: ["products", params.toString()], queryFn: () => api<ProductList>(`/products?${params}`), placeholderData: keepPreviousData });
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return <div><PageHeader title="Products">{can("catalogue.manage") && <Link to="/products/new" className={primaryBtn}>Add product</Link>}</PageHeader>
    <Card className="mb-4"><div className="grid gap-3 sm:grid-cols-3"><input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Search name, brand or SKU" className={inputClass}/><select value={brandId} onChange={(e) => { setBrandId(e.target.value); setPage(1); }} className={inputClass}><option value="">All brands</option>{brands.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select><select value={categoryId} onChange={(e) => { setCategoryId(e.target.value); setPage(1); }} className={inputClass}><option value="">All categories</option>{categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div></Card>
    {isLoading && <Loading/>}<ErrorText error={error}/>
    {data && <Card><div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-gray-500"><tr><th className="pb-2">Product</th><th className="pb-2">Brand</th><th className="pb-2">Category</th><th className="pb-2">Variants</th></tr></thead><tbody>{data.items.map((p) => <tr key={p.id} className="align-top border-t"><td className="py-3 font-medium">{p.name}</td><td className="py-3">{p.brand.name}</td><td className="py-3">{p.category.name}</td><td className="py-3"><ul className="space-y-1">{p.variants.map((v) => <li key={v.id} className={v.isActive ? "" : "text-gray-400 line-through"}>{variantLabel(v)} · {v.sku} · {formatMoney(v.listPrice)}</li>)}</ul></td></tr>)}{data.items.length === 0 && <tr><td colSpan={4} className="py-6 text-center text-gray-500">No products found.</td></tr>}</tbody></table></div>
      <div className="mt-4 flex items-center justify-between text-sm text-gray-600"><span>{data.total} products · page {data.page} of {totalPages}</span><div className="flex gap-2"><button className={secondaryBtn} disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><button className={secondaryBtn} disabled={page >= totalPages} onClick={() => setPage(page + 1)}>Next</button></div></div>
    </Card>}
  </div>;
}
