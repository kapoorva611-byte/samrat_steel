import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { useText } from "../language";
import { productPhotos, sampleImageId } from "../images";
import type { Product, Variant } from "../types";
import { formatDimensions, variantLabel } from "../format";
import { ProductPhoto } from "../components/ProductPhoto";
import Swatch from "../components/Swatch";
import BrandLogo from "../components/BrandLogo";
import { ErrorText, Loading, secondaryBtn } from "../components/ui";

type Option = Pick<Variant,"id"|"colour"|"colourCode"|"size"|"manufacturerAvailability"|"dimensions"|"specifications"|"librarySampleId"|"swatchHex"> & { availability:string };
type Display = Pick<Product,"name"|"brand"|"modelCode"|"dimensions"|"specifications"|"images"> & { variants:Option[] };

export default function CustomerDisplay() {
  const { id } = useParams();
  const navigate = useNavigate();
  const tr = useText();
  const [selection, select] = useState<number>();
  const [photo, choose] = useState(0);
  const item = useQuery({
    queryKey:["products","display",id], gcTime:0,
    queryFn:({signal})=>api<Display>("/products/"+id+"/display",{signal}),
  });
  useEffect(()=>{
    function exit(e:KeyboardEvent) { if(e.key==="Escape") navigate("/products",{replace:true}); }
    document.addEventListener("keydown",exit);
    return ()=>document.removeEventListener("keydown",exit);
  },[navigate]);
  const p = item.data;
  const v = p?.variants.find(v=>v.id===selection) ?? p?.variants[0];
  const photos = p && v ? productPhotos(p.images,[],v.id) : [];
  return <main className="min-h-dvh bg-white p-4 text-gray-900 sm:p-8">
    <div className="mb-6 flex items-center justify-between">
      <BrandLogo className="w-40"/>
      <button className={secondaryBtn} onClick={()=>navigate("/products",{replace:true})}>{tr("Exit display")}</button>
    </div>
    {item.isLoading && <Loading/>}<ErrorText error={item.error}/>
    {p && v && <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
      <div className="min-w-0">
        <div className="[&>div]:!h-[52dvh] lg:[&>div]:!h-[68dvh]"><ProductPhoto name={p.name} large photo={photos[photo] ?? photos[0]}/></div>
        <div className="mt-3 flex gap-2 overflow-auto">{photos.map((im,i)=>
          <button key={im.thumb} onClick={()=>choose(i)} aria-pressed={photo===i} className="shrink-0 rounded-lg border-2 border-transparent aria-pressed:border-green-700">
            <img src={im.thumb} alt={p.name+" "+(i+1)} loading="lazy" className="size-20 object-contain"/>
          </button>)}</div>
      </div>
      <section className="space-y-5">
        <p className="text-lg font-semibold text-green-800">{p.brand.name} · {p.modelCode}</p>
        <h1 className="text-3xl font-bold">{p.name}</h1>
        <div className="flex flex-wrap gap-2">
          {p.variants.map(o=><button key={o.id} aria-pressed={v.id===o.id}
            className={secondaryBtn+" aria-pressed:border-green-700 aria-pressed:bg-green-50"}
            onClick={()=>{select(o.id);choose(0);}}>
            <Swatch code={o.colourCode} name={o.colour} hex={o.swatchHex} sampleImageId={sampleImageId(p.images,o.id)}
              library={o.librarySampleId ? {brandId:p.brand.id,id:o.librarySampleId}:undefined}/>
            {tr(variantLabel(o))}
          </button>)}
        </div>
        <p className="text-lg font-semibold">{tr(v.availability)}
          {v.manufacturerAvailability?.startsWith("AVAILABLE") && " · "+tr("Available on order")}</p>
        <p>{formatDimensions(v.dimensions)||formatDimensions(p.dimensions)}</p>
        {[...p.specifications??[],...v.specifications??[]].map((s,i)=><p key={i}><b>{s.label}</b> · {s.value}</p>)}
      </section>
    </div>}
  </main>;
}
