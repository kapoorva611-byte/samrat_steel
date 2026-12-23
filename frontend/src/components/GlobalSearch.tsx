import { useEffect, useRef, useState, lazy, Suspense } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search, X } from "lucide-react";
import { api } from "../api";
import { useShelf } from "../cataloguePrefs";
import { variantLabel } from "../format";
import { useDebounced } from "../hooks";
import { imageUrl, pickImageId } from "../images";
import { useText } from "../language";
import type { ProductList, Variant } from "../types";
import { ErrorText, Loading, inputClass } from "./ui";
const ProductView = lazy(() => import("./CatalogueGrid").then(m => ({ default: m.ProductView })));

type Hit = Pick<Variant, "id" | "colour" | "colourCode" | "size" | "sku" | "manufacturerAvailability" | "total" | "counted"> & {
  product: {id: number; name: string; modelCode: string | null; brand: { name: string }};
  imageId?: number; locations?: {name:string;quantity:number}[];
};

export default function GlobalSearch() {
  const tr = useText();
  const shelf = useShelf();
  const input = useRef<HTMLInputElement>(null);
  const [text, type] = useState("");
  const [open, show] = useState(false);
  const [index, highlight] = useState(0);
  const [chosen, choose] = useState<Hit>();
  const term = useDebounced(text.trim());
  const searching = !!text.trim();
  const search = useQuery({
    queryKey: ["products","quick",term],
    queryFn: ({signal}) => api<{items:Hit[];approximate:boolean}>("/products/search?q="+encodeURIComponent(term),{signal}),
    enabled: open && !!term, staleTime: 10_000,
  });
  const ids = chosen ? [chosen.product.id] : [...new Set([...shelf.searched.slice(0,4), ...shelf.recent.slice(0,5)])];
  const saved = useQuery({
    queryKey:["products","recent",ids.join(",")],
    queryFn:({signal})=>api<ProductList>("/products?browse=true&ids="+ids.join(","),{signal}),
    enabled: !!chosen || (open && !searching && ids.length > 0),
  });
  const hits: Hit[] = searching ? term === text.trim() ? search.data?.items ?? [] : [] :
    ids.flatMap(id => {
      const p = saved.data?.items.find(p => p.id === id);
      const v = p?.variants.find(v => v.isActive);
      return p && v ? [{ ...v, product: p, imageId: pickImageId(p.images,v.id) ?? undefined }] : [];
    });
  const selected = saved.data?.items[0];
  const first = selected?.variants.find(v=>v.id===chosen?.id && v.isActive) ?? selected?.variants.find(v=>v.isActive);
  function select(hit: Hit) {
    shelf.visit(hit.product.id,searching);
    choose(hit); show(false); type(""); highlight(0); input.current?.blur();
  }
  useEffect(()=>{
    function key(e:KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==="k" && !document.querySelector("dialog[open]")) {
        e.preventDefault(); input.current?.focus(); input.current?.select(); show(true);
      }
    }
    document.addEventListener("keydown",key);
    return ()=>document.removeEventListener("keydown",key);
  },[]);
  const active = Math.min(index, hits.length-1);
  return <div className="relative order-last mb-2 w-full min-w-0 md:order-none md:mb-0 md:flex-1 md:max-w-2xl"
    onBlur={e=>{if (!e.currentTarget.contains(e.relatedTarget)) show(false);}}>
    <Search size={19} className="absolute left-3 top-3.5 text-green-800"/>
    <input role="combobox" aria-controls="quick-products" aria-expanded={open} autoComplete="off"
      aria-activedescendant={open && active>=0 ? "hit-"+active : undefined}
      aria-label={tr("Find products")} placeholder={tr("Search products, colours or SKU")} ref={input}
      className={inputClass+" !mt-0 !pl-10 !pr-14"} value={text} maxLength={100}
      onFocus={()=>show(true)} onClick={()=>show(true)} onChange={e=>{type(e.target.value);highlight(0);show(true);choose(undefined);}}
      onKeyDown={e=>{
        if(e.key==="Escape"){show(false);input.current?.blur();}
        if(e.key==="Enter" && open && hits[active]) {e.preventDefault();select(hits[active]);}
        if(["ArrowDown","ArrowUp"].includes(e.key) && hits.length){
          e.preventDefault();show(true);
          const next=(active+(e.key==="ArrowDown"?1:-1)+hits.length)%hits.length;
          highlight(next);document.getElementById("hit-"+next)?.scrollIntoView({block:"nearest"});
        }
      }}/>
    {open || text ? <button className="absolute right-1 top-0 grid size-11 place-items-center" aria-label={tr("Clear")}
      onClick={()=>{type("");show(false);highlight(0);}}><X size={18}/></button> :
      <kbd className="pointer-events-none absolute right-3 top-3 hidden text-sm text-gray-500 lg:block">Ctrl K</kbd>}
    {open && <div id="quick-products" role="listbox" className="absolute z-50 mt-1 max-h-[65dvh] w-full overflow-auto rounded-xl border border-gray-200 bg-white p-2 shadow-xl">
      {!searching && <p className="p-2 text-sm">{tr(ids.length ? "Recent searches and views" : "Type a name, brand or model")}</p>}
      {searching && search.data?.approximate && !!hits.length && <p className="px-2 text-sm">{tr("Similar spellings")}</p>}
      {searching && (term!==text.trim() || search.isLoading) ? <Loading/> : searching && !hits.length && !search.error && <p className="p-3">{tr("No products found.")}</p>}
      <ErrorText error={searching?search.error:saved.error}/>
      {hits.map((v,i)=><button type="button" role="option" id={"hit-"+i} key={v.id} aria-selected={i===active}
        onMouseDown={e=>e.preventDefault()} onClick={()=>select(v)}
        className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-gray-50 aria-selected:bg-green-50">
        {v.imageId ? <img className="size-14 shrink-0 object-contain" src={imageUrl(v.imageId,"thumb")} alt="" loading="lazy"/> :
          <span className="grid size-14 shrink-0 place-items-center rounded bg-gray-100 text-lg">{v.product.name[0]}</span>}
        <span className="min-w-0 break-words text-sm">
          <b className="block text-base">{v.product.brand.name} · {v.product.name} {v.product.modelCode}</b>
          {variantLabel(v)} · {v.sku}
          {v.total!==undefined && <span className="block font-semibold text-green-800">{v.counted ? v.total + tr(" in stock") : tr("Not counted")}
            {v.locations?.map(l=>" · "+l.name+" "+l.quantity)}</span>}
          {v.manufacturerAvailability?.startsWith("AVAILABLE") && <span className="block">{tr("Available on order")}</span>}
        </span>
      </button>)}
    </div>}
    {chosen && saved.isLoading && <Loading/>}
    {chosen && <ErrorText error={saved.error}/>}
    {chosen && selected && first && <Suspense fallback={<Loading/>}><ProductView product={selected} first={first} close={()=>choose(undefined)}/></Suspense>}
  </div>;
}
