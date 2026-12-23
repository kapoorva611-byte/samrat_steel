import { deliveryCount } from "../receiptMath";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useAuth } from "../auth";
import { Badge, Card, ErrorText, PageHeader, inputClass, primaryBtn, secondaryBtn } from "../components/ui";
import type { Invoice, InvoiceLine, Supplier } from "./PurchasesPage";

type Receipt = { correction:{id:number}|null; invoiceId:number; decidedAt:string|null; decidedBy:{name:string}|null; id: number; status: "PENDING" | "APPROVED" | "REJECTED"|"DRAFT"|"RETURNED"; submittedAt: string; note: string | null; rejectionReason: string | null; invoice: { invoiceNumber: string; supplier: Supplier }; godown: { name: string }; submittedBy: { name: string }; lines: { balanceBefore:number|null; balanceAfter:number|null; physicallyReceivedQty: number; shortageQty: number; damagedQty: number; rejectedQty: number; approvedQty: number | null; usableQty: number; note: string | null; invoiceLine: InvoiceLine }[] };
type Count = { physicallyReceivedQty:string; damagedQty:string; rejectedQty:string };
const empty = {physicallyReceivedQty:"",damagedQty:"0",rejectedQty:"0"};
const headings=["Product","Colour / size","Expected","Received","Damaged","Rejected","Usable","Short"];
function Heading(){return <thead><tr>{headings.map(h=><th key={h} className="px-2 py-3 text-left">{h}</th>)}</tr></thead>}
function Item({line}:{line:InvoiceLine}){
  return <><td className="px-2">{line.variant?.product.name}<div className="text-xs text-gray-500">{line.variant?.sku}</div></td><td>{[line.variant?.colour,line.variant?.size].filter(Boolean).join(" · ") || "Standard"}</td></>
}
function CountForm({invoice,saved,returned,done}:{invoice:Invoice;saved?:Receipt;returned?:Receipt;done:(draft:boolean)=>void}){
  const lines=invoice.lines.filter(l=>l.lineType==="STOCK" && l.outstandingQuantity>0);
  const initial=saved??returned;
  const [checked,setChecked]=useState(false);
  const [note,setNote]=useState(initial?.note??"");
  const [counts,setCounts]=useState<Record<number,Count>>(()=>Object.fromEntries((initial?.lines??[]).map(l=>[l.invoiceLine.id,{
    physicallyReceivedQty:String(l.physicallyReceivedQty),damagedQty:String(l.damagedQty),rejectedQty:String(l.rejectedQty)
  }])));
  const rows=lines.map(line=>{
    const c=counts[line.id]??empty;
    const received=Number(c.physicallyReceivedQty),damaged=Number(c.damagedQty),rejected=Number(c.rejectedQty);
    const {usable,short,invalid}=deliveryCount(line.outstandingQuantity, received, damaged, rejected);
    return {line,c,received,damaged,rejected,usable,short,invalid};
  });
  const save=useMutation({mutationFn:(draft:boolean)=>api("/purchases/invoices/"+invoice.id+"/receipts",{method:"POST",body:{
    godownId:invoice.destinationGodown?.id,draft,note,correctionOfId:returned?.id,
    lines:rows.map(r=>({invoiceLineId:r.line.id,physicallyReceivedQty:r.received,damagedQty:r.damaged,rejectedQty:r.rejected}))
  }}),onSuccess:(_,draft)=>done(draft)});
  const invalid=rows.some(r=>r.invalid);
  return <Card><div className="flex flex-wrap justify-between gap-2">
    <div><h2 className="font-semibold">{invoice.supplier.name} · {invoice.invoiceNumber}</h2>
    <p>{invoice.destinationGodown?.name} · {invoice.invoiceDate?.slice(0,10)}</p>
    {invoice.originalDocumentKey && <a href={"/api/purchases/invoices/"+invoice.id+"/document"} target="_blank" rel="noreferrer" className="text-green-800 underline">View original invoice</a>}</div>
    <button className={secondaryBtn} onClick={()=>{if(rows.some(r=>r.received||r.damaged||r.rejected)&&!window.confirm("Replace the counts you entered with the quantities on the bill?"))return;setChecked(false);setCounts(Object.fromEntries(lines.map(l=>[l.id,{...empty,physicallyReceivedQty:String(l.outstandingQuantity)}])))}}>Fill as invoiced</button>
  </div>
  {returned && <p className="text-amber-800">Correction requested · {returned.rejectionReason}</p>}
  <p className="my-3 text-sm">Count all pieces received, including broken and rejected pieces. Count each piece only once.</p>
  <div className="overflow-x-auto"><table className="receipt-count w-full text-sm"><Heading/><tbody>{rows.map(({line,c,usable,short,invalid})=>
    <tr key={line.id} className={invalid?"bg-red-50":"border-t"}><Item line={line}/><td><span className="lg:hidden">Expected </span>{line.outstandingQuantity}</td>
    {(["physicallyReceivedQty","damagedQty","rejectedQty"] as const).map((key,i)=><td key={key} className="p-1">
      <span className="mb-1 block font-medium lg:hidden">{headings[i+3]}</span>
      <input inputMode="numeric" aria-label={headings[i+3]+" "+line.variant?.sku} type="number" min="0" step="1" placeholder="0" className="min-h-11 w-full min-w-0 rounded-lg border border-gray-300 bg-white px-2 py-2 lg:w-20" value={c[key]} onChange={e=>{setChecked(false);setCounts({...counts,[line.id]:{...c,[key]:e.target.value}})}}/>
    </td>)}<td><span className="lg:hidden">Usable </span>{usable}</td><td>{short<0?"Extra "+(-short):<><span className="lg:hidden">Short </span>{short}</>}</td></tr>)}</tbody></table></div>
  {invalid&&<p className="text-red-700">Check highlighted counts. Damaged plus rejected cannot exceed received, and received cannot exceed expected.</p>}
  <label className="my-4 block">Remarks<textarea className={inputClass} maxLength={1000} value={note} onChange={e=>setNote(e.target.value)}/></label>
  <div className="flex flex-wrap gap-2"><button className={secondaryBtn} disabled={invalid||save.isPending} onClick={()=>save.mutate(true)}>Save draft</button>
  <label className="order-first flex w-full items-center gap-3 pb-3 font-medium"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/>I counted the goods and checked these numbers.</label>
  <button className={primaryBtn} disabled={!checked||invalid||save.isPending||!rows.some(r=>r.received)} onClick={()=>save.mutate(false)}>Submit for Approval</button></div>
  <ErrorText error={save.error}/></Card>
}

export default function ReceiptsPage({view}:{view:"receive"|"history"|"approve"}){
  const {can}=useAuth();
  const admin=view==="approve";
  const enabled=can(admin?"stock.manage":"stock.request");
  const client=useQueryClient();
  const [selected,setSelected]=useState("");
  const [message,setMessage]=useState("");
  const invoices=useQuery({queryKey:["purchase-invoices"],queryFn:()=>api<Invoice[]>("/purchases/invoices"),enabled:enabled&&view==="receive"});
  const receipts=useQuery({queryKey:["goods-receipts"],queryFn:()=>api<Receipt[]>("/purchases/receipts"),enabled});
  const refresh=()=>{for(const key of ["purchase-invoices","goods-receipts","stock-summary","movements","availability","dashboard","supplier-profile"]) void client.invalidateQueries({queryKey:[key]})};
  const decision=useMutation({mutationFn:({id,decision,rejectionReason}:{id:number;decision:string;rejectionReason?:string})=>api("/purchases/receipts/"+id+"/decision",{method:"POST",body:{decision,rejectionReason}}),onSuccess:(_,input)=>{setMessage(input.decision==="APPROVE"?"Receipt approved. Stock updated.":input.decision==="RETURN"?"Sent back for correction.":"Receipt rejected.");refresh()}});
  if(!enabled) return <p>Access denied</p>;
  const list=receipts.data??[];
  const available=invoices.data?.filter(i=>i.destinationGodown && ["OPEN","PARTIALLY_RECEIVED"].includes(i.status)&& i.lines.some(l=>l.outstandingQuantity>0)&&!i.lines.some(l=>l.pendingPhysicalQuantity>0))??[];
  const invoice=available.find(i=>String(i.id)===selected);
  const current=list.filter(r=>r.invoiceId===invoice?.id);
  const records=list.filter(r=>admin?r.status==="PENDING":view==="history"||r.status==="RETURNED"&&!r.correction);
  return <div className="space-y-4"><PageHeader title={admin?"Pending Approvals":view==="receive"?"Receive Goods":"My Submissions"}/>
    <ErrorText error={invoices.error??receipts.error??decision.error}/>{message&&<p role="status">{message}</p>}
    {view==="receive"&&<><select aria-label="Invoice to receive" className={inputClass} value={invoice?selected:""} onChange={e=>{setMessage("");setSelected(e.target.value)}}>
      <option value="">{invoices.isLoading?"Loading…":available.length?"Choose an invoice":"No deliveries awaiting a count"}</option>
      {available.map(i=><option key={i.id} value={i.id}>{i.invoiceNumber} · {i.supplier.name} · {i.destinationGodown?.name}</option>)}</select>
      {invoice&&receipts.data&&<CountForm key={invoice.id} invoice={invoice} saved={current.find(r=>r.status==="DRAFT")} returned={current.find(r=>r.status==="RETURNED"&&!r.correction)} done={draft=>{setMessage(draft?"Draft saved":"Submitted for approval"); if(!draft)setSelected(""); refresh()}}/>}</>}
    {view!=="receive" && !records.length && <p>{receipts.isLoading?"Loading…":"No receipts here yet."}</p>}
    {records.map(r=><Card key={r.id}><div className="flex flex-wrap justify-between">
      <b>{r.invoice.supplier.name} · {r.invoice.invoiceNumber} · {r.godown.name}</b><Badge tone={r.status==="APPROVED"?"green":"amber"}>{r.status}</Badge></div>
      <p className="text-sm">{r.submittedBy.name} · {new Date(r.submittedAt).toLocaleString()} · {r.note}</p>
      {r.decidedBy&&<p>{r.decidedBy.name} · {r.decidedAt && new Date(r.decidedAt).toLocaleString()} · {r.rejectionReason}</p>}
      <div className="my-3 overflow-x-auto"><table className="w-full text-sm"><Heading/><tbody>{r.lines.map(l=><tr className="border-t" key={l.invoiceLine.id}><Item line={l.invoiceLine}/>
      {[l.shortageQty+l.physicallyReceivedQty,l.physicallyReceivedQty,l.damagedQty,l.rejectedQty,l.usableQty,l.shortageQty].map((n,i)=><td key={i} className="p-2">{n}</td>)}</tr>)}</tbody></table></div>
      {r.lines.map(l=>l.note&&<p key={l.invoiceLine.id}>{l.invoiceLine.variant?.sku} · {l.note}</p>)}
      {admin && <div className="flex flex-wrap gap-2">{["APPROVE","RETURN","REJECT"].map((action,i)=><button key={action} disabled={decision.isPending} className={i?secondaryBtn:primaryBtn} onClick={()=>{
        const reason=i?window.prompt("Reason for "+(i===1?"correction":"rejection"))?.trim():undefined;
        if(!i||reason)decision.mutate({id:r.id,decision:action,rejectionReason:reason});
      }}>{["Approve receipt","Return for correction","Reject with reason"][i]}</button>)}</div>}
    </Card>)}
    {admin&&<details><summary className="cursor-pointer text-green-800">Receipt decision history</summary><ReceiptsHistory records={list.filter(r=>r.status!=="PENDING")}/></details>}
  </div>
}
function ReceiptsHistory({records}:{records:Receipt[]}) {
  return <div>{records.map(r=><div key={r.id} className="border-b py-3 text-sm">
    <b>{r.invoice.supplier.name} · {r.invoice.invoiceNumber} · {r.godown.name} · {r.status}</b>
    <p>{r.submittedBy.name} · {new Date(r.submittedAt).toLocaleString()} · {r.note}</p>
    <p>{r.decidedBy?.name} · {r.decidedAt&&new Date(r.decidedAt).toLocaleString()} {r.rejectionReason}</p>
    {r.lines.map(l=><p key={l.invoiceLine.id}>{l.invoiceLine.variant?.sku} · Received {l.physicallyReceivedQty}, usable {l.usableQty}, damaged {l.damagedQty}, rejected {l.rejectedQty}, short {l.shortageQty} {l.balanceAfter!==null && " · Balance "+l.balanceBefore+" → "+l.balanceAfter}</p>)}
  </div>)}</div>
}
