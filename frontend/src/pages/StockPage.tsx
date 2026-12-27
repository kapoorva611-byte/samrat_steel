import { useText } from "../language";
import StockImport from "../components/StockImport";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "../auth";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronRight, Warehouse, Store, Search } from "lucide-react";
import { api } from "../api";
import { useBrands, useDebounced, useCategories, useGodowns, usePendingPhotos } from "../hooks";
import { formatDimensions, variantLabel } from "../format";
import { ProductThumb } from "../components/ProductPhoto";
import { productPhotos, sampleImageId } from "../images";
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
  primaryBtn,
  secondaryBtn,
} from "../components/ui";

function Figure({ label, value }: { label: string; value: number }) {
  const tr = useText();
  return <div><p className="text-sm text-gray-500">{tr(label)}</p><p className="text-2xl font-semibold text-gray-900">{value.toLocaleString("en-IN")}</p></div>;
}

async function downloadCsv(filters: string) {
  const esc = (value: string) => {
    const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const csv = ["\uFEFFCategory,Brand,Model,Variant,SKU,Total units,Where\r\n"];
  const params = new URLSearchParams(filters);
  params.set("pageSize", "100");
  for (let page = 1; ; page++) {
    params.set("page", String(page));
    const data = await api<StockSummary>(`/stock/summary?${params}`);
    for (const p of data.items) {
      for (const v of p.variants) {
        csv.push([p.category, p.brand, p.name, variantLabel(v), v.sku, String(v.totalUnits),
          v.godowns.map(g => `${g.godown}: ${g.quantity}`).join("; "),
        ].map(esc).join(",") + "\r\n");
      }
    }
    if (page * data.pageSize >= data.productCount || !data.items.length) break;
  }
  const url = URL.createObjectURL(new Blob(csv, { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "stock-list.csv";
  link.click();
  URL.revokeObjectURL(url);
}

export default function StockPage() {
  const tr = useText();
  const categories = useCategories();
  const brands = useBrands();
  const godowns = useGodowns();
  const pending = usePendingPhotos();
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [brandId, setBrandId] = useState("");
  const [godownId, setGodownId] = useState("");
  const { can } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const importing = searchParams.has("import");
  const [status,setStatus] = useState(searchParams.get("status") === "low" ? "low" : "");

  const params = new URLSearchParams();
  const term = useDebounced(search.trim());
  if (term) params.set("search", term);
  if (categoryId) params.set("categoryId", categoryId);
  if (brandId) params.set("brandId", brandId);
  if (godownId) params.set("godownId", godownId);


  if (status) params.set("status", status);
  const filters = params.toString();
  const [cursor, setCursor] = useState({ filters, page: 1 });
  const page = cursor.filters === filters ? cursor.page : 1;
  params.set("page", String(page));
  const move = (page: number) => {
    setCursor({ filters, page });
    window.scrollTo(0, 0);
  };
  const download = useMutation({ mutationFn: downloadCsv });
  const { data, isLoading, error } = useQuery({
    queryKey: ["stock-summary", params.toString()],
    queryFn: ({ signal }) => api<StockSummary>(`/stock/summary?${params}`, { signal }),
  });
  const locations = (godowns.data??[]).filter(g=>g.isActive && (!godownId || g.id===Number(godownId)));
  const items = data?.items ?? [];
  const pages = data ? Math.max(1, Math.ceil(data.productCount / data.pageSize)) : 1;
  const categoryName = categories.data?.find((category) => String(category.id) === categoryId)?.name;
  const godownName = godowns.data?.find((godown) => String(godown.id) === godownId)?.name;

  const [compare,setCompare]=useState(false);
  const totals = new Map(data?.locationTotals.map(g => [g.godownId, g.quantity]));
  return <div>
    <PageHeader title={tr("Stock overview")} subtitle="Find a product or check stock by location.">
      <div className="flex flex-wrap gap-2">
        {can("stock.manage") && (
          <Link className={primaryBtn} to="/stock/actions?receive=1">{tr("Add stock")}</Link>
        )}
        {can("stock.manage") && (
          <button className={secondaryBtn} aria-controls="stock-import" aria-expanded={importing}
            onClick={() => setSearchParams(importing ? {} : { import: "1" })}>
            {importing ? tr("Hide stock import") : tr("Import stock quantities")}
          </button>
        )}
        {can("catalogue.manage") && <Link to="/catalogue/imports?pdf=1" className={secondaryBtn}>{tr("Upload catalogue")}</Link>}
        {data && data.items.length > 0 && <button disabled={download.isPending || term !== search.trim()} onClick={() => download.mutate(filters)} className={secondaryBtn}>{download.isPending ? tr("Preparing list...") : tr("Download list (CSV)")}</button>}
      </div>
    </PageHeader>
    {can("stock.manage") && <div id="stock-import" hidden={!importing}><StockImport/></div>}
    <Card className="mb-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr]">
      <label className="relative"><Search size={20} className="absolute left-3 top-4 text-gray-500"/><input aria-label={tr("Find stock")} value={search} onChange={(e)=>setSearch(e.target.value)} placeholder={tr("Name, model, brand, category or SKU")} className={inputClass+" pl-10"}/></label>
      <select aria-label={tr("Location")} value={godownId} onChange={(e)=>setGodownId(e.target.value)} className={inputClass}>
        <option value="">{tr("All locations")}</option>{godowns.data?.filter(g=>g.isActive).map(g=><option key={g.id} value={g.id}>{g.name}</option>)}
      </select>
      <select aria-label={tr("Availability")} value={status} className={inputClass} onChange={e=>setStatus(e.target.value)}>
        <option value="">{tr("All products")}</option><option value="in">{tr("In stock")}</option><option value="out">{tr("Out of stock")}</option><option value="uncounted">{tr("Not counted")}</option><option value="low">{tr("Low stock")}</option>
      </select>
      </div>
      <details className="mt-2"><summary>{tr("Brand and category")} {brandId||categoryId?" ✓":""}</summary>
        <div className="grid gap-3 sm:grid-cols-2">
          <select aria-label={tr("Category")} className={inputClass} value={categoryId} onChange={e=>setCategoryId(e.target.value)}><option value="">{tr("All categories")}</option>{categories.data?.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <select aria-label={tr("Brand")} className={inputClass} value={brandId} onChange={e=>setBrandId(e.target.value)}><option value="">{tr("All brands")}</option>{brands.data?.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select>
        </div>
      </details>
      {(brandId||godownId||categoryId||search||status)&&<button className="text-sm font-medium text-green-700 underline" onClick={()=>{setBrandId("");setGodownId("");setCategoryId("");setStatus("");setSearch("")}}>{tr("Show all stock")}</button>}
    </Card>
    <ErrorText error={download.error??godowns.error??brands.error??categories.error??pending.error}/>
    {isLoading && <Loading/>}<ErrorText error={error}/>
    {data && <>
      <Card className="mb-4"><p className="text-sm font-medium text-green-800">{categoryName ?? tr("All products")}{godownName ? ` · ${godownName}` : ""}</p><div className="mt-3 flex flex-wrap gap-x-12 gap-y-3"><Figure label="Units in stock" value={data.totalUnits}/><Figure label="Models" value={data.productCount}/><Figure label="Variants" value={data.variantCount}/></div></Card>
      <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {locations.map(location=><button key={location.id} className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white p-4 text-left hover:border-green-500" onClick={()=>setGodownId(godownId?"":String(location.id))}>
          {location.type==="SHOWROOM"?<Store className="text-green-700"/>:<Warehouse className="text-green-700"/>}
          <span className="flex-1"><b>{location.name}</b><span className="block text-sm text-gray-600">{location.type==="SHOWROOM"?tr("Showroom"):tr("Godown")}</span></span>
          <span className="font-semibold">{totals.has(location.id)?totals.get(location.id)?.toLocaleString("en-IN")+" "+tr("units"):tr("Not counted")}</span>
        </button>)}
      </div>
      {locations.length>1&&<div className="mb-3 flex flex-wrap gap-2">{["Products","Compare locations"].map((label,i)=><button key={label} className={compare===!!i?"min-h-11 rounded-lg bg-green-700 px-4 text-sm font-semibold text-white":secondaryBtn} aria-pressed={compare===!!i} onClick={()=>setCompare(!!i)}>{tr(label)}</button>)}</div>}
      {compare&&locations.length>1&&items.length>0?<Card>
        <p className="mb-4 text-sm text-gray-600">{tr("A dash means nobody has counted this item here. A zero means no units are left.")}</p>
        <div className="overflow-auto"><table className="w-full text-left text-sm">
          <thead><tr><th className="sticky left-0 bg-white pr-3">{tr("Product")}</th>{locations.map(g=><th className="min-w-24 px-3 text-right" key={g.id}>{g.name}</th>)}<th className="pl-4 text-right">{tr("Total")}</th></tr></thead>
          <tbody>{items.map(p=>p.variants.map(v=><tr className="border-t border-gray-100" key={v.variantId}>
            <td className="sticky left-0 min-w-32 max-w-56 break-words bg-white py-3 pr-3"><div className="flex items-center gap-2">
              <ProductThumb size={44} photo={productPhotos(p.images, pending.byProduct.get(p.productId), v.variantId)[0]} name={p.name}/>
              <div className="min-w-0"><b>{p.name}</b><div className="text-gray-600">{variantLabel(v)} · {v.sku}</div></div>
            </div></td>
            {locations.map(g=><td className="px-3 text-right text-base" key={g.id}>{v.godowns.filter(l=>l.godownId===g.id).map(l=>l.quantity+(l.reserved?" ("+l.reserved+" "+tr("Reserved")+")":""))[0]??"—"}</td>)}
            <td className="pl-4 text-right font-semibold">{v.counted?v.totalUnits:"—"}</td>
          </tr>))}</tbody></table></div></Card>:
      <Card className="p-0">{data.items.length === 0 ? <EmptyState title={tr("Nothing matches these filters")} hint="Try clearing a filter, or receive stock for this product."/> : data.items.map((product) => <details key={product.productId} className="group border-t border-gray-100 first:border-t-0">
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-2 py-3 hover:bg-gray-50"><div className="flex min-w-0 items-center gap-2 break-words"><ChevronRight size={16} className="text-gray-400 transition-transform group-open:rotate-90"/><ProductThumb photo={productPhotos(product.images, pending.byProduct.get(product.productId))[0]} name={product.name}/><div><p className="font-medium text-gray-900">{product.name}</p><p className="text-xs text-gray-500">{[product.modelCode, product.series ? `Series: ${product.series}` : null, formatDimensions(product.dimensions) || null].filter(Boolean).join(" · ")}</p><p className="text-xs text-gray-500">{product.brand} · {product.category} · {product.variants.length} {product.variants.length === 1 ? tr("variant") : tr("variants")}</p></div></div>{product.totalUnits === 0 ? <Badge tone="amber">{product.variants.some(v=>v.counted) ? tr("Out of stock") : tr("0 recorded · Not counted")}</Badge> : <span className="text-lg font-semibold text-gray-900">{product.totalUnits.toLocaleString("en-IN")} · {product.variants.some(v=>v.totalUnits<v.reorderLevel) ? tr("Low stock") : tr("In stock")}</span>}</summary>
        <div className="overflow-x-auto bg-gray-50 px-5 py-3"><table className="w-full text-sm"><thead className="text-left text-gray-500"><tr><th>{tr("Variant")}</th><th>SKU</th><th>{tr("Where it is")}</th><th className="text-right">{tr("Units")}</th></tr></thead><tbody>{product.variants.map((variant) => <tr key={variant.variantId} className="border-t border-gray-200"><td className="py-2 pr-4"><div className="flex items-center gap-2"><Swatch size="sm" name={variant.colour ?? variant.libraryName} library={variant.librarySampleId ? { brandId: product.brandId, id: variant.librarySampleId } : undefined} code={variant.colourCode} hex={variant.swatchHex} sampleImageId={sampleImageId(product.images, variant.variantId)}/><span>{variantLabel(variant)}</span></div></td><td className="py-2 pr-4 text-gray-600">{variant.sku}</td><td className="py-2 pr-4 text-gray-600">{variant.godowns.length === 0 ? tr("None") : variant.godowns.map((godown) => `${godown.godown}: ${godown.quantity}${godown.reserved?" ("+godown.reserved+" "+tr("Reserved")+")":""}`).join(", ")}</td><td className={`py-2 text-right font-medium ${variant.totalUnits === 0 ? "text-gray-400" : ""}`}>{variant.counted ? variant.totalUnits : tr("0 recorded · Not counted")}</td></tr>)}</tbody></table></div>
      </details>)}</Card>}
      {(pages > 1 || page > 1) && <nav className="mt-4 flex flex-wrap items-center justify-center gap-4">
        <button className={secondaryBtn} disabled={page === 1} onClick={() => move(page - 1)}>{tr("Previous")}</button>
        <span aria-live="polite">{page} / {pages}</span>
        <button className={secondaryBtn} disabled={page >= pages} onClick={() => move(page + 1)}>{tr("Next")}</button>
      </nav>}
    </>}
  </div>;
}
