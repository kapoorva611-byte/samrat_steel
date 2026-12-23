import { validRupees } from "../format";
import { useText } from "../language";
import ApprovalList from "../components/ApprovalList";
import VariantPicker from "../components/VariantPicker";
import { deliveryCount } from "../receiptMath";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useAuth } from "../auth";
import { Badge, Card, ErrorText, PageHeader, inputClass, primaryBtn, secondaryBtn } from "../components/ui";
import type { Invoice, InvoiceLine, Supplier } from "./PurchasesPage";

type Receipt = { correction:{id:number}|null; invoiceId:number; decidedAt:string|null; decidedBy:{name:string}|null; id: number; status: "PENDING" | "APPROVED" | "REJECTED"|"DRAFT"|"RETURNED"; submittedAt: string; note: string | null; rejectionReason: string | null; invoice: { invoiceNumber: string; supplier: Supplier }; godown: { name: string }; submittedBy: { id: number; name: string }; lines: { balanceBefore:number|null; balanceAfter:number|null; physicallyReceivedQty: number; shortageQty: number; damagedQty: number; rejectedQty: number; approvedQty: number | null; usableQty: number; note: string | null; invoiceLine: InvoiceLine }[] };
type Count = { physicallyReceivedQty:string; damagedQty:string; rejectedQty:string };
const empty = {physicallyReceivedQty:"",damagedQty:"0",rejectedQty:"0"};
const headings=["Product","Colour / size","Expected","Received","Damaged","Rejected","Usable","Short"];
function Heading(){
  const tr = useText();
  return <thead><tr>{headings.map(h=><th key={h} className="px-2 py-3 text-left">{tr(h)}</th>)}</tr></thead>}
function Item({line}:{line:InvoiceLine}){
  return <><td className="px-2">{line.variant?.product.name ?? line.newModel?.name ?? line.description}<div className="text-xs text-gray-500">{line.variant?.sku ?? (line.newModel ? line.newModel.brand + " · New model" : line.supplierProductCode)}</div></td><td>{[line.variant?.colour ?? line.newModel?.colour,line.variant?.size ?? line.newModel?.size].filter(Boolean).join(" · ") || "Standard"}</td></>
}
function CountForm({invoice,saved,returned,done}:{invoice:Invoice;saved?:Receipt;returned?:Receipt;done:(draft:boolean)=>void}){
  const tr = useText();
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
    {invoice.originalDocumentKey && <a href={"/api/purchases/invoices/"+invoice.id+"/document"} target="_blank" rel="noreferrer" className="text-green-800 underline">{tr("View original invoice")}</a>}</div>
    <button className={secondaryBtn} onClick={()=>{if(rows.some(r=>r.received||r.damaged||r.rejected)&&!window.confirm(tr("Replace the counts you entered with the quantities on the bill?")))return;setChecked(false);setCounts(Object.fromEntries(lines.map(l=>[l.id,{...empty,physicallyReceivedQty:String(l.outstandingQuantity)}])))}}>{tr("Fill as invoiced")}</button>
  </div>
  {returned && <p className="text-amber-800">{tr("Correction requested ·")} {returned.rejectionReason}</p>}
  <p className="my-3 text-sm">{tr("Count all pieces received, including broken and rejected pieces. Count each piece only once.")}</p>
  <div className="overflow-x-auto"><table className="receipt-count w-full text-sm"><Heading/><tbody>{rows.map(({line,c,usable,short,invalid})=>
    <tr key={line.id} className={invalid?"bg-red-50":"border-t"}><Item line={line}/><td><span className="lg:hidden">{tr("Expected")} </span>{line.outstandingQuantity}</td>
    {(["physicallyReceivedQty","damagedQty","rejectedQty"] as const).map((key,i)=><td key={key} className="p-1">
      <span className="mb-1 block font-medium lg:hidden">{tr(headings[i+3])}</span>
      <input inputMode="numeric" aria-label={tr(headings[i+3])+" "+(line.variant?.sku ?? line.newModel?.name ?? line.description)} type="number" min="0" step="1" placeholder="0" className="min-h-11 w-full min-w-0 rounded-lg border border-gray-300 bg-white px-2 py-2 lg:w-20" value={c[key]} onChange={e=>{setChecked(false);setCounts({...counts,[line.id]:{...c,[key]:e.target.value}})}}/>
    </td>)}<td><span className="lg:hidden">{tr("Usable")} </span>{usable}</td><td>{short<0?tr("Extra")+" "+(-short):<><span className="lg:hidden">{tr("Short")} </span>{short}</>}</td></tr>)}</tbody></table></div>
  {invalid&&<p className="text-red-700">{tr("Check highlighted counts. Damaged plus rejected cannot exceed received, and received cannot exceed expected.")}</p>}
  <label className="my-4 block">{tr("Remarks")}<textarea className={inputClass} maxLength={1000} value={note} onChange={e=>setNote(e.target.value)}/></label>
  <div className="flex flex-wrap gap-2"><button className={secondaryBtn} disabled={invalid||save.isPending} onClick={()=>save.mutate(true)}>{tr("Save draft")}</button>
  <label className="order-first flex w-full items-center gap-3 pb-3 font-medium"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/>{tr("I counted the goods and checked these numbers.")}</label>
  <button className={primaryBtn} disabled={!checked||invalid||save.isPending||!rows.some(r=>r.received)} onClick={()=>save.mutate(false)}>{tr("Submit for Approval")}</button></div>
  <ErrorText error={save.error}/></Card>
}

export default function ReceiptsPage({view}:{view:"receive"|"history"|"approve"}){
  const tr = useText();
  const {can,user,canPrice}=useAuth();
  const [prices,setPrices]=useState<Record<string,string>>({});
  const pricing = (r:Receipt) => canPrice ? r.lines.flatMap(l=>{
    const sellingPrice=prices[r.id+"-"+l.invoiceLine.id]?.trim();
    return sellingPrice && l.usableQty>0 ? [{invoiceLineId:l.invoiceLine.id,sellingPrice}] : [];
  }) : [];
  const invalidPrice=(r:Receipt)=>pricing(r).some(p=> !validRupees(p.sellingPrice) || Number(p.sellingPrice)<=0);
  const [links,setLinks]=useState<Record<number,number|null>>({});
  const pendingModels=(r:Receipt)=>r.lines.filter((l)=>!l.invoiceLine.variant && l.physicallyReceivedQty>0);
  const eligible=(r:Receipt)=>admin && !invalidPrice(r) && r.submittedBy.id!==user?.id &&
    pendingModels(r).every((l)=>l.invoiceLine.newModel && can("catalogue.manage"));
  const assignments=(r:Receipt)=>pendingModels(r).flatMap(({invoiceLine:{id}})=>
    links[id] ? [{invoiceLineId:id,variantId:links[id]}] : []);
  const admin=view==="approve";
  const enabled=can(admin?"stock.manage":"stock.request");
  const client=useQueryClient();
  const [selected,setSelected]=useState("");
  const [message,setMessage]=useState("");
  const invoices=useQuery({queryKey:["purchase-invoices"],queryFn:()=>api<Invoice[]>("/purchases/invoices"),enabled:enabled&&view==="receive"});
  const receipts=useQuery({queryKey:["goods-receipts"],queryFn:()=>api<Receipt[]>("/purchases/receipts"),enabled});
  const refresh=()=>{for(const key of ["purchase-invoices","goods-receipts","stock-summary","movements","availability","dashboard","supplier-profile","products","product","variant-search","stock-levels","brands","categories"]) void client.invalidateQueries({queryKey:[key]})};
  const decision=useMutation({mutationFn:({receipt,decision,rejectionReason}:{receipt:Receipt;decision:string;rejectionReason?:string})=>api("/purchases/receipts/"+receipt.id+"/decision",{method:"POST",body:{decision,rejectionReason,prices:decision==="APPROVE"?pricing(receipt):undefined,links:decision==="APPROVE"?assignments(receipt):undefined}}),onSuccess:(_,input)=>{setMessage(input.decision==="APPROVE"?tr("Receipt approved. Stock updated."):input.decision==="RETURN"?tr("Sent back for correction."):tr("Receipt rejected."));refresh()}});
  if(!enabled) return <p>{tr("Access denied")}</p>;
  const list=receipts.data??[];
  const available=invoices.data?.filter(i=>i.destinationGodown && ["OPEN","PARTIALLY_RECEIVED"].includes(i.status)&& i.lines.some(l=>l.outstandingQuantity>0)&&!i.lines.some(l=>l.pendingPhysicalQuantity>0))??[];
  const invoice=available.find(i=>String(i.id)===selected);
  const current=list.filter(r=>r.invoiceId===invoice?.id);
  const records=list.filter(r=>admin?r.status==="PENDING":view==="history"||r.status==="RETURNED"&&!r.correction);
  return <div className="space-y-4"><PageHeader title={admin?tr("Pending Approvals"):view==="receive"?tr("Receive Goods"):tr("My Submissions")}/>
    <ErrorText error={invoices.error??receipts.error??decision.error}/>{message&&<p role="status">{tr(message)}</p>}
    {view==="receive"&&<><select aria-label={tr("Invoice to receive")} className={inputClass} value={invoice?selected:""} onChange={e=>{setMessage("");setSelected(e.target.value)}}>
      <option value="">{invoices.isLoading?tr("Loading…"):available.length?tr("Choose an invoice"):tr("No deliveries awaiting a count")}</option>
      {available.map(i=><option key={i.id} value={i.id}>{i.invoiceNumber} · {i.supplier.name} · {i.destinationGodown?.name}</option>)}</select>
      {invoice&&receipts.data&&<CountForm key={invoice.id} invoice={invoice} saved={current.find(r=>r.status==="DRAFT")} returned={current.find(r=>r.status==="RETURNED"&&!r.correction)} done={draft=>{setMessage(draft?tr("Draft saved"):tr("Submitted for approval")); if(!draft)setSelected(""); refresh()}}/>}</>}
    {view!=="receive" && !records.length && <p>{receipts.isLoading?tr("Loading…"):tr("No receipts here yet.")}</p>}
    <ApprovalList items={records} eligible={eligible} busy={decision.isPending} refresh={refresh}
      describe={(r)=>r.invoice.invoiceNumber+" · "+r.godown.name+" · +"+r.lines.reduce((total,l)=>total+l.usableQty,0)+" usable"}
      approve={(r)=>api("/purchases/receipts/"+r.id+"/decision",{method:"POST",body:{decision:"APPROVE",prices:pricing(r),links:assignments(r)}})}>
      {(r,saving)=><Card key={r.id}><div className="flex flex-wrap justify-between">
      <b>{r.invoice.supplier.name} · {r.invoice.invoiceNumber} · {r.godown.name}</b><Badge tone={r.status==="APPROVED"?"green":"amber"}>{r.status}</Badge></div>
      <p className="text-sm">{r.submittedBy.name} · {new Date(r.submittedAt).toLocaleString()} · {r.note}</p>
      {r.decidedBy&&<p>{r.decidedBy.name} · {r.decidedAt && new Date(r.decidedAt).toLocaleString()} · {r.rejectionReason}</p>}
      <div className="my-3 overflow-x-auto"><table className="w-full text-sm"><Heading/><tbody>{r.lines.map(l=><tr className="border-t" key={l.invoiceLine.id}><Item line={l.invoiceLine}/>
      {[l.shortageQty+l.physicallyReceivedQty,l.physicallyReceivedQty,l.damagedQty,l.rejectedQty,l.usableQty,l.shortageQty].map((n,i)=><td key={i} className="p-2">{n}</td>)}</tr>)}</tbody></table></div>
      {r.lines.map(l=>l.note&&<p key={l.invoiceLine.id}>{l.invoiceLine.variant?.sku ?? l.invoiceLine.newModel?.name ?? l.invoiceLine.description} · {l.note}</p>)}
      {admin && pendingModels(r).map(({invoiceLine:line})=><div key={line.id} className="my-3 rounded-lg bg-amber-50 p-3 text-sm">
        <b>{[line.newModel?.brand, line.newModel?.name, line.newModel?.modelCode, line.newModel?.colour, line.newModel?.size].filter(Boolean).join(" · ")}</b>
        <p>{tr("Approval will use an exact match or add this model to Products.")}</p>
        {can("catalogue.manage") && <details><summary>{tr("Choose an existing variant instead")}</summary>
          <VariantPicker value={links[line.id]??null} initialSearch={line.newModel?.name??""} onChange={(id)=>setLinks({...links,[line.id]:id})}/>
        </details>}
      </div>)}
      {admin && canPrice && r.lines.some(l=>l.usableQty>0) && <details className="my-3 rounded-lg border border-gray-200 p-3" open={r.lines.some(l=>l.usableQty && !l.invoiceLine.variant?.listPrice && !l.invoiceLine.newModel?.sellingPrice)}>
        <summary className="cursor-pointer font-semibold text-green-800">{tr("Check prices")} · {tr("Optional")}</summary>
        <p className="my-2 text-sm">{tr("Buy is the supplier rate per piece. Leave Sell blank to keep the current price.")}</p>
        {r.lines.filter(l=>l.usableQty>0).map(({invoiceLine:line})=>{
          const key=r.id+"-"+line.id;
          const current=line.variant?.listPrice ?? line.newModel?.sellingPrice;
          return <div className="grid grid-cols-[minmax(0,1fr)_7rem] items-center gap-3 border-t border-gray-200 py-2" key={key}>
            <div className="break-words">
              <b>{line.variant?.product.name ?? line.newModel?.name ?? line.description}</b> {line.variant?.sku ?? line.newModel?.colour}
              <p className="text-sm">{line.unitCost!=null ? tr("Buy ₹")+line.unitCost : tr("No rate on invoice")}</p>
              {current && <p className="text-sm">{tr("Sell ₹")}{current}</p>}
            </div>
            <label>{tr("Sell ₹")}<input className={inputClass} inputMode="decimal" placeholder={current ?? "—"} disabled={saving}
              value={prices[key]??""} onChange={e=>setPrices({...prices,[key]:e.target.value})}/></label>
          </div>;
        })}
        {invalidPrice(r) && <p role="alert" className="text-red-700">{tr("Check the prices. Use rupees and up to two decimal places.")}</p>}
      </details>}
      {admin && <div className="flex flex-wrap gap-2">{["APPROVE","RETURN","REJECT"].map((action,i)=><button key={action} disabled={saving||r.submittedBy.id===user?.id||(!i&&!eligible(r))} className={i?secondaryBtn:primaryBtn} onClick={()=>{
        if (!i && !window.confirm(tr("Approve these records and update stock?")+" · "+r.invoice.invoiceNumber)) return;
        const reason=i?window.prompt(tr(i===1?"Reason for correction":"Reason for rejection"))?.trim():undefined;
        if(!i||reason)decision.mutate({receipt:r,decision:action,rejectionReason:reason});
      }}>{tr(["Approve receipt","Return for correction","Reject with reason"][i])}</button>)}</div>}
    </Card>}
    </ApprovalList>
    {admin&&<details><summary className="cursor-pointer text-green-800">{tr("Receipt decision history")}</summary><ReceiptsHistory records={list.filter(r=>r.status!=="PENDING")}/></details>}
  </div>
}
function ReceiptsHistory({records}:{records:Receipt[]}) {
  const tr = useText();
  return <div>{records.map(r=><div key={r.id} className="border-b py-3 text-sm">
    <b>{r.invoice.supplier.name} · {r.invoice.invoiceNumber} · {r.godown.name} · {tr(r.status)}</b>
    <p>{r.submittedBy.name} · {new Date(r.submittedAt).toLocaleString()} · {r.note}</p>
    <p>{r.decidedBy?.name} · {r.decidedAt&&new Date(r.decidedAt).toLocaleString()} {r.rejectionReason}</p>
    {r.lines.map(l=><p key={l.invoiceLine.id}>{l.invoiceLine.variant?.sku ?? l.invoiceLine.newModel?.name ?? l.invoiceLine.description} · {tr("Received")} {l.physicallyReceivedQty}, {tr("Usable")} {l.usableQty}, {tr("Damaged")} {l.damagedQty}, {tr("Rejected")} {l.rejectedQty}, {tr("Short")} {l.shortageQty} {l.balanceAfter!==null && " · "+tr("Balance")+" "+l.balanceBefore+" → "+l.balanceAfter}</p>)}
  </div>)}</div>
}
