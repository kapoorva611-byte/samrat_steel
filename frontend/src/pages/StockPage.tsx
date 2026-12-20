import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { api } from "../api";
import { useBrands, useCategories, useGodowns } from "../hooks";
import { formatDimensions, variantLabel } from "../format";
import Thumb from "../components/Thumb";
import { pickImageId } from "../images";
import { sampleImageId } from "../images";
import Swatch from "../components/Swatch";
import type { StockSummary } from "../types";
import {
  Badge,
  Card,
  EmptyState,
  ErrorText,
  Loading,
  PageHeader,
  inputClass,
  secondaryBtn,
} from "../components/ui";

function Figure({ label, value }: { label: string; value: number }) {
  return <div><p className="text-sm text-gray-500">{label}</p><p className="text-2xl font-semibold text-gray-900">{value.toLocaleString("en-IN")}</p></div>;
}

function downloadCsv(data: StockSummary) {
  const esc = (value: string) => {
    const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const rows: string[][] = [["Category", "Brand", "Model", "Variant", "SKU", "Total units", "Where"]];
  for (const product of data.items) {
    for (const variant of product.variants) {
      rows.push([
        product.category,
        product.brand,
        product.name,
        variantLabel(variant),
        variant.sku,
        String(variant.totalUnits),
        variant.godowns.map((godown) => `${godown.godown}: ${godown.quantity}`).join("; "),
      ]);
    }
  }
  const csv = "\uFEFF" + rows.map((row) => row.map(esc).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "stock-list.csv";
  link.click();
  URL.revokeObjectURL(url);
}

export default function StockPage() {
  const categories = useCategories();
  const brands = useBrands();
  const godowns = useGodowns();
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [brandId, setBrandId] = useState("");
  const [godownId, setGodownId] = useState("");
  const [inStockOnly, setInStockOnly] = useState(false);

  const params = new URLSearchParams();
  if (search.trim()) params.set("search", search.trim());
  if (categoryId) params.set("categoryId", categoryId);
  if (brandId) params.set("brandId", brandId);
  if (godownId) params.set("godownId", godownId);
  if (inStockOnly) params.set("inStockOnly", "true");

  const { data, isLoading, error } = useQuery({
    queryKey: ["stock-summary", params.toString()],
    queryFn: () => api<StockSummary>(`/stock/summary?${params}`),
    placeholderData: keepPreviousData,
  });
  const categoryName = categories.data?.find((category) => String(category.id) === categoryId)?.name;
  const godownName = godowns.data?.find((godown) => String(godown.id) === godownId)?.name;

  return <div>
    <PageHeader title="Stock overview" subtitle="How many of each kind of furniture you have, and where it is.">
      {data && data.items.length > 0 && <button onClick={() => downloadCsv(data)} className={secondaryBtn}>Download list (CSV)</button>}
    </PageHeader>
    <Card className="mb-4"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search model, brand or SKU" className={inputClass}/>
      <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={inputClass}><option value="">All categories</option>{categories.data?.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select>
      <select value={brandId} onChange={(e) => setBrandId(e.target.value)} className={inputClass}><option value="">All brands</option>{brands.data?.map((brand) => <option key={brand.id} value={brand.id}>{brand.name}</option>)}</select>
      <select value={godownId} onChange={(e) => setGodownId(e.target.value)} className={inputClass}><option value="">All godowns</option>{godowns.data?.map((godown) => <option key={godown.id} value={godown.id}>{godown.name}</option>)}</select>
    </div>
      <label className="mt-3 flex items-center gap-2 text-sm text-gray-600"><input type="checkbox" checked={inStockOnly} onChange={(e) => setInStockOnly(e.target.checked)}/>Show only models that are in stock</label>
    </Card>
    {isLoading && <Loading/>}<ErrorText error={error}/>
    {data && <>
      <Card className="mb-4"><p className="text-sm font-medium text-green-800">{categoryName ?? "All products"}{godownName ? ` in ${godownName}` : ""}</p><div className="mt-3 flex flex-wrap gap-x-12 gap-y-3"><Figure label="Units in stock" value={data.totalUnits}/><Figure label="Models" value={data.productCount}/><Figure label="Variants" value={data.variantCount}/></div></Card>
      <Card className="p-0">{data.items.length === 0 ? <EmptyState title="Nothing matches these filters" hint="Try clearing a filter, or receive stock for this product."/> : data.items.map((product) => <details key={product.productId} className="group border-t border-gray-100 first:border-t-0">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-3 hover:bg-gray-50"><div className="flex items-center gap-3"><ChevronRight size={16} className="text-gray-400 transition-transform group-open:rotate-90"/><Thumb imageId={pickImageId(product.images)} size={44} alt={product.name}/><div><p className="font-medium text-gray-900">{product.name}</p><p className="text-xs text-gray-500">{[product.modelCode, product.series ? `Series: ${product.series}` : null, formatDimensions(product.dimensions) || null].filter(Boolean).join(" ? ")}</p><p className="text-xs text-gray-500">{product.brand} · {product.category} · {product.variants.length} {product.variants.length === 1 ? "variant" : "variants"}</p></div></div>{product.totalUnits === 0 ? <Badge tone="amber">Out of stock</Badge> : <span className="text-lg font-semibold text-gray-900">{product.totalUnits.toLocaleString("en-IN")}</span>}</summary>
        <div className="overflow-x-auto bg-gray-50 px-5 py-3"><table className="w-full text-sm"><thead className="text-left text-gray-500"><tr><th>Variant</th><th>SKU</th><th>Where it is</th><th className="text-right">Units</th></tr></thead><tbody>{product.variants.map((variant) => <tr key={variant.variantId} className="border-t border-gray-200"><td className="py-2 pr-4"><div className="flex items-center gap-2"><Swatch size="sm" code={variant.colourCode} hex={variant.swatchHex} sampleImageId={sampleImageId(product.images, variant.variantId)}/><span>{variantLabel(variant)}</span></div></td><td className="py-2 pr-4 text-gray-600">{variant.sku}</td><td className="py-2 pr-4 text-gray-600">{variant.godowns.length === 0 ? "None" : variant.godowns.map((godown) => `${godown.godown}: ${godown.quantity}`).join(", ")}</td><td className={`py-2 text-right font-medium ${variant.totalUnits === 0 ? "text-gray-400" : ""}`}>{variant.totalUnits}</td></tr>)}</tbody></table></div>
      </details>)}</Card>
    </>}
  </div>;
}
