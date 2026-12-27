import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { useShelf } from "../cataloguePrefs";
import { formatDimensions, variantLabel } from "../format";
import { productPhotos } from "../images";
import { useText } from "../language";
import type { Product, ProductList } from "../types";
import { ProductPhoto } from "./ProductPhoto";
import { ErrorText, Loading, secondaryBtn } from "./ui";

export function ShelfActions({id}:{id:number}) {
  const shelf = useShelf();
  const tr = useText();
  return <div className="flex flex-wrap gap-2">
    {(["pinned","compare"] as const).map(key => {
      const active = shelf[key].includes(id);
      const max = key==="compare"?3:30;
      return <button key={key} type="button" className={secondaryBtn+" aria-pressed:bg-green-50"} aria-pressed={active}
        disabled={!active && shelf[key].length>=max} onClick={()=>shelf.toggle(key,id)}>
        {tr(key==="compare"?(active?"Remove comparison":"Compare"):(active?"Unpin":"Pin"))}
        {key==="compare" && " ("+shelf.compare.length+"/3)"}
      </button>;
    })}
  </div>;
}

const labels = { recent:"Recently viewed", searched:"Recently searched", frequent:"Frequently selected", pinned:"Pinned", compare:"Compare" };
export function ProductShelf({open}:{open:(p:Product)=>void}) {
  const tr = useText();
  const shelf = useShelf();
  const [mode, set] = useState<keyof typeof labels>();
  const ids = mode ? shelf[mode] : [];
  const list = useQuery({
    queryKey:["products","shelf",ids.join(",")], enabled:!!ids.length,
    queryFn:({signal})=>api<ProductList>("/products?browse=true&pageSize=30&ids="+ids.join(","),{signal}),
  });
  return <>
    <div className="my-2 flex flex-wrap gap-2">
      {(Object.keys(labels) as (keyof typeof labels)[]).filter(k=>shelf[k].length).map(k=>
        <button key={k} className="min-h-11 rounded-lg border border-gray-200 px-3 font-medium aria-pressed:bg-green-100"
          aria-pressed={mode===k} onClick={()=>set(mode===k?undefined:k)}>{tr(labels[k])} ({shelf[k].length})</button>)}
    </div>
    {!!ids.length && <div className="mb-4 flex gap-3 overflow-x-auto">
      {list.isLoading && <Loading/>}<ErrorText error={list.error}/>
      {ids.map(id=>{
        const p=list.data?.items.find(p=>p.id===id);
        if(!p) return null;
        const options=p.variants.filter(v=>v.isActive);
        return <section key={id} className="w-56 shrink-0 rounded-xl border border-gray-200 bg-white p-3 md:flex-1">
          <button className="w-full text-left" onClick={()=>open(p)}>
            <ProductPhoto name={p.name} photo={productPhotos(p.images)[0]}/>
            <b>{p.brand.name} · {p.name} {p.modelCode}</b>
          </button>
          {mode==="compare" && <>
            <p>{formatDimensions(p.dimensions)}</p>
            {p.specifications?.map((s,i)=><p key={i}>{s.label} · {s.value}</p>)}
            {options.map(v=><p key={v.id}>{variantLabel(v)} · {v.total===undefined ? v.sku : v.counted ? v.total + tr(" in stock") : tr("Not counted")}</p>)}
          </>}
          <ShelfActions id={p.id}/>
        </section>;
      })}
      {mode==="compare" && <button className="self-start p-2 underline" onClick={shelf.clearComparison}>{tr("Clear")}</button>}
    </div>}
  </>;
}
