import StockImport from "../components/StockImport";
import { useAuth } from "../auth";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Warehouse, Store, Search } from "lucide-react";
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
  const { can } = useAuth();
  const [status,setStatus] = useState("");

  const params = new URLSearchParams();
  if (search.trim()) params.set("search", search.trim());
  if (categoryId) params.set("categoryId", categoryId);
  if (brandId) params.set("brandId", brandId);
  if (godownId) params.set("godownId", godownId);


  const { data: summary, isLoading, error } = useQuery({
    queryKey: ["stock-summary", params.toString()],
    queryFn: () => api<StockSummary>(`/stock/summary?${params}`),

  });
  const locations = (godowns.data??[]).filter(g=>g.isActive && (!godownId || g.id===Number(godownId)));
  const items = summary?.items.filter(p=>!status || (status==="in" ? p.totalUnits>0 :
    status==="out" ? p.totalUnits===0 && p.variants.some(v=>v.counted) :
    status==="low" ? p.variants.some(v=>v.totalUnits<v.reorderLevel) : p.variants.some(v=>!v.counted))) ?? [];
  const data=summary && {items,productCount:items.length,totalUnits:items.reduce((n,p)=>n+p.totalUnits,0),variantCount:items.reduce((n,p)=>n+p.variants.length,0)};
  const categoryName = categories.data?.find((category) => String(category.id) === categoryId)?.name;
  const godownName = godowns.data?.find((godown) => String(godown.id) === godownId)?.name;

  const [compare,setCompare]=useState(false);
  const [limit,setLimit]=useState(60);
  const totals=new Map<number,number>();
  for(const product of items)for(const variant of product.variants)for(const place of variant.godowns)
    totals.set(place.godownId,(totals.get(place.godownId)??0)+place.quantity);
  return <div>
    <PageHeader title="Stock overview" subtitle="Find a product or check stock by location.">
      {data && data.items.length > 0 && <button onClick={() => downloadCsv(data)} className={secondaryBtn}>Download list (CSV)</button>}
    </PageHeader>
    {can("stock.manage") && <StockImport/>}
    <Card className="mb-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr]">
      <label className="relative"><Search size={20} className="absolute left-3 top-4 text-gray-500"/><input aria-label="Find stock" value={search} onChange={(e)=>setSearch(e.target.value)} placeholder="Search name, colour or code" className={inputClass+" pl-10"}/></label>
      <select aria-label="Location" value={godownId} onChange={(e)=>setGodownId(e.target.value)} className={inputClass}>
        <option value="">All locations</option>{godowns.data?.filter(g=>g.isActive).map(g=><option key={g.id} value={g.id}>{g.name}</option>)}
      </select>
      <select aria-label="Availability" value={status} className={inputClass} onChange={e=>setStatus(e.target.value)}>
        <option value="">All products</option><option value="in">In stock</option><option value="out">Out of stock</option><option value="uncounted">Not counted</option><option value="low">Low stock</option>
      </select>
      </div>
      <details className="mt-2"><summary>Brand and category {brandId||categoryId?"· Filtered":""}</summary>
        <div className="grid gap-3 sm:grid-cols-2">
          <select aria-label="Category" className={inputClass} value={categoryId} onChange={e=>setCategoryId(e.target.value)}><option value="">All categories</option>{categories.data?.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <select aria-label="Brand" className={inputClass} value={brandId} onChange={e=>setBrandId(e.target.value)}><option value="">All brands</option>{brands.data?.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select>
        </div>
      </details>
      {(brandId||godownId||categoryId||search||status)&&<button className="text-sm font-medium text-green-700 underline" onClick={()=>{setBrandId("");setGodownId("");setCategoryId("");setStatus("");setSearch("")}}>Show all stock</button>}
    </Card>
    <ErrorText error={godowns.error??brands.error??categories.error}/>
    {isLoading && <Loading/>}<ErrorText error={error}/>
    {data && <>
      <Card className="mb-4"><p className="text-sm font-medium text-green-800">{categoryName ?? "All products"}{godownName ? ` in ${godownName}` : ""}</p><div className="mt-3 flex flex-wrap gap-x-12 gap-y-3"><Figure label="Units in stock" value={data.totalUnits}/><Figure label="Models" value={data.productCount}/><Figure label="Variants" value={data.variantCount}/></div></Card>
      <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {locations.map(location=><button key={location.id} className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white p-4 text-left hover:border-green-500" onClick={()=>setGodownId(godownId?"":String(location.id))}>
          {location.type==="SHOWROOM"?<Store className="text-green-700"/>:<Warehouse className="text-green-700"/>}
          <span className="flex-1"><b>{location.name}</b><span className="block text-sm text-gray-600">{location.type==="SHOWROOM"?"Showroom":"Godown"}</span></span>
          <span className="font-semibold">{totals.has(location.id)?totals.get(location.id)?.toLocaleString("en-IN")+" units":"Not counted"}</span>
        </button>)}
      </div>
      {locations.length>1&&<div className="mb-3 flex gap-2">{["Products","Compare locations"].map((label,i)=><button key={label} className={compare===!!i?"min-h-11 rounded-lg bg-green-700 px-4 text-sm font-semibold text-white":secondaryBtn} aria-pressed={compare===!!i} onClick={()=>setCompare(!!i)}>{label}</button>)}</div>}
      {compare&&locations.length>1&&items.length>0?<Card>
        <p className="mb-4 text-sm text-gray-600">A dash means nobody has counted this item here. A zero means no units are left.</p>
        <div className="overflow-auto"><table className="w-full text-left text-sm">
          <thead><tr><th className="sticky left-0 bg-white pr-3">Product</th>{locations.map(g=><th className="min-w-24 px-3 text-right" key={g.id}>{g.name}</th>)}<th className="pl-4 text-right">Total</th></tr></thead>
          <tbody>{items.slice(0,limit).map(p=>p.variants.map(v=><tr className="border-t border-gray-100" key={v.variantId}>
            <td className="sticky left-0 min-w-32 max-w-56 break-words bg-white py-3 pr-3"><b>{p.name}</b><div className="text-gray-600">{variantLabel(v)} · {v.sku}</div></td>
            {locations.map(g=><td className="px-3 text-right text-base" key={g.id}>{v.godowns.find(l=>l.godownId===g.id)?.quantity??"—"}</td>)}
            <td className="pl-4 text-right font-semibold">{v.counted?v.totalUnits:"—"}</td>
          </tr>))}</tbody></table></div></Card>:
      <Card className="p-0">{data.items.length === 0 ? <EmptyState title="Nothing matches these filters" hint="Try clearing a filter, or receive stock for this product."/> : data.items.slice(0,limit).map((product) => <details key={product.productId} className="group border-t border-gray-100 first:border-t-0">
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-2 py-3 hover:bg-gray-50"><div className="flex items-center gap-3"><ChevronRight size={16} className="text-gray-400 transition-transform group-open:rotate-90"/><Thumb imageId={pickImageId(product.images)} size={44} alt={product.name}/><div><p className="font-medium text-gray-900">{product.name}</p><p className="text-xs text-gray-500">{[product.modelCode, product.series ? `Series: ${product.series}` : null, formatDimensions(product.dimensions) || null].filter(Boolean).join(" · ")}</p><p className="text-xs text-gray-500">{product.brand} · {product.category} · {product.variants.length} {product.variants.length === 1 ? "variant" : "variants"}</p></div></div>{product.totalUnits === 0 ? <Badge tone="amber">{product.variants.some(v=>v.counted) ? "Out of stock" : "0 recorded · Not counted"}</Badge> : <span className="text-lg font-semibold text-gray-900">{product.totalUnits.toLocaleString("en-IN")} · {product.variants.some(v=>v.totalUnits<v.reorderLevel) ? "Low stock" : "In stock"}</span>}</summary>
        <div className="overflow-x-auto bg-gray-50 px-5 py-3"><table className="w-full text-sm"><thead className="text-left text-gray-500"><tr><th>Variant</th><th>SKU</th><th>Where it is</th><th className="text-right">Units</th></tr></thead><tbody>{product.variants.map((variant) => <tr key={variant.variantId} className="border-t border-gray-200"><td className="py-2 pr-4"><div className="flex items-center gap-2"><Swatch size="sm" code={variant.colourCode} hex={variant.swatchHex} sampleImageId={sampleImageId(product.images, variant.variantId)}/><span>{variantLabel(variant)}</span></div></td><td className="py-2 pr-4 text-gray-600">{variant.sku}</td><td className="py-2 pr-4 text-gray-600">{variant.godowns.length === 0 ? "None" : variant.godowns.map((godown) => `${godown.godown}: ${godown.quantity}`).join(", ")}</td><td className={`py-2 text-right font-medium ${variant.totalUnits === 0 ? "text-gray-400" : ""}`}>{variant.counted ? variant.totalUnits : "0 recorded · Not counted"}</td></tr>)}</tbody></table></div>
      </details>)}</Card>}
      {items.length>limit&&<button className={secondaryBtn+" mt-4"} onClick={()=>setLimit(limit+60)}>Show more products</button>}
    </>}
  </div>;
}
