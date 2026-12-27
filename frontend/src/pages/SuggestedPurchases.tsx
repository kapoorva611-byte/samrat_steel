import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { variantLabel } from "../format";
import { useText } from "../language";
import { Card, PageHeader, ErrorText, Loading, inputClass, secondaryBtn, primaryBtn } from "../components/ui";

type Row = { id:number; name:string; sku:string; colour:string|null; colourCode:string|null; size:string|null;
  brand:string; supplier:string|null; supplierId:number; available:number; outstanding:number; reorderLevel:number; suggested:number };
const title = (p:Row)=>[p.brand,p.name,variantLabel(p),p.sku].join(" · ");

function SupplierOrder({ rows }: {rows: Row[]}) {
  const tr = useText();
  const [quantities, change] = useState<Record<number,string>>({});
  const [selected, select] = useState<number[]>([]);
  const [message, setMessage] = useState("");
  const quantity = (r:Row)=>quantities[r.id] ?? String(r.suggested);
  const items = rows.filter(r=>selected.includes(r.id));
  const invalid = items.some(r=>!Number.isSafeInteger(Number(quantity(r))) || Number(quantity(r))<1);
  const supplier=rows[0].supplier || tr("Supplier unassigned");
  const order = [tr("Purchase request")+" · Samrat Steel",supplier,...items.map(r=>title(r)+" × "+quantity(r))].join("\n");
  async function copy(){
    try {await navigator.clipboard.writeText(order);setMessage(tr("Copied"));}
    catch {setMessage(order);}
  }
  return <Card>
    <h2 className="text-lg font-semibold">{supplier}</h2>
    <button className="min-h-11 text-green-800 underline" onClick={()=>select(items.length?[]:rows.filter(r=>r.suggested>0).map(r=>r.id))}>
      {tr(items.length?"Clear selection":"Select suggested items")}
    </button>
    {rows.map(r=><div key={r.id} className="grid items-center gap-3 border-t border-gray-200 py-3 sm:grid-cols-[1fr_8rem]">
      <label className="flex min-h-12 items-center gap-3">
        <input type="checkbox" className="size-5 shrink-0" checked={selected.includes(r.id)}
          onChange={e=>select(e.target.checked?[...selected,r.id]:selected.filter(id=>id!==r.id))}/>
        <span><b>{title(r)}</b>
          <span className="block text-sm">{tr("In stock")} {r.available} · {tr("On the way")} {r.outstanding} · {tr("Reorder level")} {r.reorderLevel} · {tr("Suggested")} {r.suggested}</span>
        </span>
      </label>
      <label>{tr("Order quantity")}<input type="number" min="0" inputMode="numeric" className={inputClass} value={quantity(r)}
        onChange={e=>change({...quantities,[r.id]:e.target.value})}/></label>
    </div>)}
    {invalid && <p role="alert">{tr("Enter a positive whole number")}</p>}
    {!!items.length && !invalid && <div className="mt-3 flex flex-wrap gap-2">
      <button className={primaryBtn} onClick={copy}>{tr("Copy order")} ({items.length})</button>
      <button className={secondaryBtn} onClick={()=>{
        const summary=document.getElementById("print-order");
        if (!summary) return;
        summary.textContent=order;document.body.classList.add("printing-order");
        try { window.print(); } finally { document.body.classList.remove("printing-order");summary.textContent=""; }
      }}>{tr("Print / Save PDF")}</button>
      <a className={secondaryBtn} href={"https://wa.me/?text="+encodeURIComponent(order)} target="_blank" rel="noreferrer">{tr("Share on WhatsApp")}</a>
    </div>}
    {message && <p className="whitespace-pre-wrap" role="status">{message}</p>}
  </Card>;
}

export default function SuggestedPurchases(){
  const tr=useText();
  const [page, turn]=useState(1);
  const [supplier, filter]=useState("");
  const suppliers=useQuery({queryKey:["suppliers","names"],queryFn:()=>api<{id:number;name:string}[]>("/purchases/suppliers")});
  const {data,error,isLoading}=useQuery({queryKey:["dashboard","suggested",supplier,page],
    queryFn:()=>api<{items:Row[];more:boolean}>("/dashboard/suggested?page="+page+(supplier?"&supplier="+supplier:""))});
  const groups=new Map<number,Row[]>();
  for(const row of data?.items??[]){
    const list=groups.get(row.supplierId)??[];list.push(row);groups.set(row.supplierId,list);
  }
  return <div className="space-y-4">
    <PageHeader title={tr("Suggested purchases")} subtitle="Review one supplier at a time. Orders are never sent automatically."/>
    <select aria-label={tr("Supplier")} value={supplier} className={inputClass} onChange={e=>{filter(e.target.value);turn(1);}}>
      <option value="">{tr("All suppliers")}</option><option value="0">{tr("Supplier unassigned")}</option>
      {suppliers.data?.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
    </select>
    <p className="text-sm">{tr("Suggestions subtract outstanding deliveries. Without a target, sold-out items suggest one piece.")}</p>
    {isLoading && <Loading/>}<ErrorText error={error??suppliers.error}/>
    {data && !data.items.length && <p>{tr("No purchases to suggest")}</p>}
    {Array.from(groups,([id,rows])=><SupplierOrder key={id} rows={rows}/>)}
    {(page>1||data?.more) && <div className="flex items-center gap-3">
      <button className={secondaryBtn} disabled={page===1} onClick={()=>turn(page-1)}>{tr("Previous")}</button>
      {page}<button className={secondaryBtn} disabled={!data?.more} onClick={()=>turn(page+1)}>{tr("Next")}</button>
      <p>{tr("Selection applies to this page.")}</p>
    </div>}
  </div>;
}
