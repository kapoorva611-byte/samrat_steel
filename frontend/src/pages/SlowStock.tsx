import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { useText } from "../language";
import { Card, PageHeader, Loading, ErrorText, primaryBtn, secondaryBtn } from "../components/ui";

type Row = { name:string; brand:string; sku:string; location:string; quantity:number; lastSale:string; days:number };
export default function SlowStock(){
  const tr=useText();
  const [days, choose]=useState(90);
  const [page, turn]=useState(1);
  const {data,isLoading,error}=useQuery({queryKey:["dashboard","slow",days,page],
    queryFn:()=>api<{items:Row[];more:boolean}>("/dashboard/slow?days="+days+"&page="+page)});
  return <>
    <PageHeader title={tr("Slow-moving stock")} subtitle="Only items with past sales at this location are shown."/>
    <div className="mb-4 flex flex-wrap gap-2">{[30,60,90,180].map(n=>
      <button key={n} className={n===days?primaryBtn:secondaryBtn} onClick={()=>{choose(n);turn(1);}}>{n} {tr("days")}</button>)}</div>
    {isLoading && <Loading/>}<ErrorText error={error}/>
    {data && <Card>
      {!data.items.length && <p>{tr("No qualifying items with enough sales history.")}</p>}
      {data.items.map(r=><div key={r.sku+"/"+r.location} className="flex flex-wrap justify-between gap-2 border-b border-gray-200 py-3">
        <div><b>{r.brand} · {r.name}</b> · {r.sku}<p>{r.location} · {r.quantity} {tr("units")}</p></div>
        <div>{tr("Last sale")} · {r.lastSale}<p>{r.days} {tr("days ago")}</p></div>
      </div>)}
      {(page>1||data.more) && <div className="mt-3 flex gap-3">
        <button className={secondaryBtn} disabled={page===1} onClick={()=>turn(page-1)}>{tr("Previous")}</button>
        <button className={secondaryBtn} disabled={!data.more} onClick={()=>turn(page+1)}>{tr("Next")}</button>
      </div>}
    </Card>}
  </>;
}
