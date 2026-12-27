import { validRupees } from "../format";
import { InvoiceAmounts } from "../components/InvoiceAmounts";
import { useText } from "../language";
import { useEffect, useState, type FormEvent } from "react";
import InvoiceReview from "../components/InvoiceReview";
import { ArrowLeft, Camera, ChevronRight, Download, FileUp, PencilLine } from "lucide-react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiUpload } from "../api";
import { useAuth } from "../auth";
import VariantPicker from "../components/VariantPicker";
import GodownSelect from "../components/GodownSelect";
import { Badge, Card, ErrorText, Field, PageHeader, inputClass, primaryBtn, secondaryBtn, Loading } from "../components/ui";

export type Supplier = { id: number; name: string; address?: string | null; phone?: string | null; email?: string | null; gstin?: string | null };
export type InvoiceModel = { name: string; brand: string; category: string; modelCode: string; colour: string; size: string };
export type InvoiceLine = { unitCost:string|null; newModel?: InvoiceModel & { sellingPrice?:string }; supplierProductCode?: string | null; id: number; lineType: "STOCK" | "CHARGE"; invoiceQuantity: number; outstandingQuantity: number; approvedPhysicalQuantity: number; pendingPhysicalQuantity: number; approvedStockQuantity: number; hasDiscrepancy: boolean; description: string | null; variant: { listPrice?:string|null; sku: string; colour: string | null; size: string | null; product: { name: string } } | null };
export type Invoice = { id: number; invoiceDate:string|null; invoiceNumber: string; status: string; destinationGodown: { id: number; name: string } | null; originalDocumentKey: string | null; closureNote: string | null; closedBy: { name: string } | null; supplier: Supplier; lines: InvoiceLine[] };

export type ImportLine = { rawText:string; reviewedData?:{sellingPrice?:string|null;skipped?:boolean;newModel?:InvoiceModel|null}; id: number; rowNumber: number; lineType: "STOCK" | "CHARGE"; matchClass: string; variantId: number | null; description: string | null; supplierProductCode: string | null; quantity: number | null; unitCost: string | null; lineSubtotal: string | null; taxRate: string | null; taxAmount: string | null; discountAmount: string | null; lineTotal: string | null; variant: { listPrice?: string|null; sku: string; product: { name: string } } | null };
export type InvoiceImport = { sourceType:string; rawText:string|null; id: number; sourceName: string; status: string; extractionError: string | null; supplierId: number | null; invoiceNumber: string | null; invoiceDate: string | null; subtotal: string | null; taxTotal: string | null; discountTotal: string | null; invoiceTotal: string | null; destinationGodownId: number | null; extractedHeader?: { reviewedQuantity?:number|null; document?:{name:string}|null; extracted?: { printedQuantity?:number|null; ocrUsed?:boolean;checkRates?:boolean; references?:Record<string,string>; supplier?: { name: string | null; address: string | null; phone: string | null; email: string | null; gstin: string | null } }; supplierMatch?: { status: string; candidateIds: number[] } }; lines: ImportLine[] };
type InvoiceDraftLine = { sellingPrice?:string;current?:string|null; variantId: number | null; invoiceQuantity: string; unitCost: string };


export default function PurchasesPage({suppliersOnly=false}:{suppliersOnly?:boolean}) {
  const tr = useText();
  const { can, canPrice } = useAuth(); const admin = can("purchases.manage");  const queryClient = useQueryClient();
  const [manual,setManual]=useState(false);
  const suppliers = useQuery({ queryKey: ["suppliers"], queryFn: () => api<Supplier[]>("/purchases/suppliers") });
  const invoices = useQuery({ queryKey: ["purchase-invoices"], queryFn: () => api<Invoice[]>("/purchases/invoices"),enabled:!suppliersOnly });

  const imports = useQuery({ queryKey: ["purchase-imports"], queryFn: () => api<Omit<InvoiceImport, "lines">[]>("/purchases/imports") , enabled: admin&&!suppliersOnly });
  const [selectedImportId, setSelectedImportId] = useState<number | null>(null);
  const importDetail = useQuery({ queryKey: ["purchase-import", selectedImportId], queryFn: () => api<InvoiceImport>(`/purchases/imports/${selectedImportId}`), staleTime:Infinity,refetchOnWindowFocus:false, enabled: admin && selectedImportId !== null });
  const refresh = () => { for (const key of [["purchase-invoices"], ["supplier-profile"], ["goods-receipts"], ["purchase-imports"], ["stock-summary"], ["dashboard"], ["products"], ["product"], ["variant-search"], ["movements"]]) void queryClient.invalidateQueries({ queryKey: key }); };
  const [supplierName, setSupplierName] = useState(""); const [supplierId, setSupplierId] = useState(""); const [invoiceNumber, setInvoiceNumber] = useState(""); const [invoiceDate, setInvoiceDate] = useState(""); const [invoiceGodownId, setInvoiceGodownId] = useState(""); const [invoiceLines, setInvoiceLines] = useState<InvoiceDraftLine[]>([{ variantId: null, invoiceQuantity: "", unitCost: "" }]);
  const [financials, setFinancials] = useState({ subtotal: "", taxTotal: "", discountTotal: "", invoiceTotal: "" });
  const [files,setFiles]=useState<File[]>([]);
  const file=files[0];
  const [progress,setProgress]=useState(""); const [document,setDocument]=useState<File|null>(null);
  const addSupplier = useMutation({ mutationFn: () => api("/purchases/suppliers", { method: "POST", body: { name: supplierName.trim() } }), onSuccess: (created) => { if(manual) setSupplierId(String((created as Supplier).id)); setSupplierName(""); void queryClient.invalidateQueries({ queryKey: ["suppliers"] }); } });
  const addInvoice = useMutation({ mutationFn: () => api("/purchases/invoices", { method: "POST", body: { supplierId: Number(supplierId), invoiceNumber: invoiceNumber.trim(), invoiceDate: invoiceDate || undefined, destinationGodownId: Number(invoiceGodownId), ...Object.fromEntries(Object.entries(financials).filter(([, value]) => value.trim())), lines: invoiceLines.map((line) => ({ variantId: line.variantId, invoiceQuantity: Number(line.invoiceQuantity), ...(line.unitCost && { unitCost: line.unitCost }), ...(line.sellingPrice && {sellingPrice:line.sellingPrice}) })) } }), onSuccess: () => { setManual(false); setInvoiceNumber(""); setInvoiceDate(""); setFinancials({ subtotal: "", taxTotal: "", discountTotal: "", invoiceTotal: "" }); setInvoiceLines([{ variantId: null, invoiceQuantity: "", unitCost: "" }]); refresh(); } });
  const uploadInvoice = useMutation({
    mutationFn:async()=>{
      let first:number|undefined;
      const errors:string[]=[];
      for (const [i,entry] of files.entries()){
        setProgress("Reading "+(i+1)+" of "+files.length+" · "+entry.name);
        const body=new FormData();body.append("file",entry);
        if(document && files.length===1) body.append("document",document);
        try{
          const result=await apiUpload<InvoiceImport>("/purchases/imports",body);
          first??=result.id;
          void queryClient.invalidateQueries({queryKey:["purchase-imports"]});
        }catch(error){errors.push(entry.name+" · "+(error instanceof Error?error.message:"Upload failed"))}
      }
      if(errors.length)throw new Error(errors.join(" · "));
      return first!;
    },
    onSuccess:id=>{setSelectedImportId(id);setFiles([]);setDocument(null);refresh()}
  });
  const saveImportHeader = useMutation({ mutationFn: (batch: InvoiceImport) => api(`/purchases/imports/${batch.id}`, { method: "PATCH", body: { reviewedQuantity: batch.extractedHeader?.reviewedQuantity || undefined, supplierId: batch.supplierId, invoiceNumber: batch.invoiceNumber?.trim() || null, invoiceDate: batch.invoiceDate?.slice(0, 10) ?? null, destinationGodownId: batch.destinationGodownId, subtotal: batch.subtotal, taxTotal: batch.taxTotal, discountTotal: batch.discountTotal, invoiceTotal: batch.invoiceTotal } }) });
  const createExtractedSupplier = useMutation({ mutationFn: (supplier: Omit<Supplier,"id">) => api<Supplier>("/purchases/suppliers", { method: "POST", body: supplier }), onSuccess: (supplier) => { if (importDetail.data) { const updated = { ...importDetail.data, supplierId: supplier.id }; queryClient.setQueryData(["purchase-import", selectedImportId], updated); } void queryClient.invalidateQueries({ queryKey: ["suppliers"] }); } });
  const saveImportLine = useMutation({ mutationFn: ({ batchId, line }: { batchId: number; line: ImportLine }) => api(`/purchases/imports/${batchId}/lines/${line.id}`, { method: "PATCH", body: { draft:true,...(canPrice && {sellingPrice:line.reviewedData?.sellingPrice??null}),newModel:line.reviewedData?.newModel??null,skipped:line.reviewedData?.skipped??false, lineType: line.lineType, matchClass: line.lineType === "CHARGE" ? "NON_STOCK_CHARGE" : line.matchClass, variantId: line.lineType === "CHARGE" ? null : line.variantId, description: line.description, supplierProductCode: line.supplierProductCode, quantity: line.quantity, unitCost: line.unitCost, lineSubtotal: line.lineSubtotal, taxRate: line.taxRate, taxAmount: line.taxAmount, discountAmount: line.discountAmount, lineTotal: line.lineTotal } }) });
  const addImportLine = useMutation({mutationFn:(id:number)=>api<ImportLine>(`/purchases/imports/${id}/lines`,{method:"POST",body:{lineType:"STOCK",matchClass:"UNMATCHED"}}),onSuccess:(line,id)=>queryClient.setQueryData<InvoiceImport>(["purchase-import",id],batch=>batch && {...batch,lines:[...batch.lines,line]})});
  const [dirty,setDirty]=useState<Set<number>>(new Set());
  const saveChanges=async(batch:InvoiceImport)=>{
    await saveImportHeader.mutateAsync(batch);
    for(const line of batch.lines) if(dirty.has(line.id)) await saveImportLine.mutateAsync({batchId:batch.id,line});
    setEdited(false);
    setDirty(prev=>new Set([...prev].filter(id=>!batch.lines.some(l=>l.id===id))));
  };
  const draft=useMutation({mutationFn:saveChanges,onSuccess:()=>{setSelectedImportId(null);refresh()}});
  const approveImport = useMutation({mutationFn:async(batch:InvoiceImport)=>{
    await saveChanges(batch);
    return api(`/purchases/imports/${batch.id}/approve`,{method:"POST"});
  },onSuccess:()=>{setSelectedImportId(null);setDirty(new Set());refresh()}});
  const rejectImport = useMutation({ mutationFn: (id: number) => api(`/purchases/imports/${id}/reject`, { method: "POST", body: { reason: "Rejected by administrator" } }), onSuccess: () => { setSelectedImportId(null); refresh(); } });


  const closeInvoice = useMutation({ mutationFn: ({ id, reason }: { id: number; reason: string }) => api(`/purchases/invoices/${id}/close`, { method: "POST", body: { reason, resolutionType: "OTHER" } }), onSuccess: refresh });


  const [headerEdited,setEdited]=useState(false);
  const setBatch = (change: Partial<InvoiceImport>) => { setEdited(true); if (importDetail.data) queryClient.setQueryData(["purchase-import", selectedImportId], { ...importDetail.data, ...change }); };
  const editMany = (changes:Map<number,Partial<ImportLine>>) => {
    setDirty(prev=>new Set([...prev,...changes.keys()]));
    queryClient.setQueryData<InvoiceImport>(["purchase-import",selectedImportId], current => current && ({
      ...current, lines: current.lines.map(line=>changes.has(line.id)?{...line,...changes.get(line.id)}:line),
    }));
  };
  const setBatchLine = (id:number, patch:Partial<ImportLine>)=>editMany(new Map([[id,patch]]));

  const unsaved = manual ? !!invoiceNumber || invoiceLines.some(l=>l.variantId || l.invoiceQuantity || l.unitCost || l.sellingPrice) :
    selectedImportId !== null && (headerEdited || dirty.size > 0);
  useEffect(()=>{
    if (!unsaved) return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[unsaved]);
  const invalidPrice = invoiceLines.some(l => (l.unitCost && !validRupees(l.unitCost)) ||
    (l.sellingPrice && (!validRupees(l.sellingPrice) || Number(l.sellingPrice)<=0)));
  if (!admin) return <p>{tr("Access denied")}</p>;
  const batch=importDetail.data?.status==="REVIEW"?importDetail.data:null;
  const waiting=imports.data?.filter(b=>b.status==="REVIEW")??[];
  const busy=draft.isPending||approveImport.isPending||rejectImport.isPending||addImportLine.isPending||createExtractedSupplier.isPending;
  return <div className="space-y-5">
    <PageHeader title={suppliersOnly?tr("Suppliers"):batch?tr("Check invoice"):manual?tr("New invoice"):tr("Purchase invoices")}
      subtitle={suppliersOnly?"Choose a supplier to see their bills.":batch?"Compare the details with your original bill.":"Send the bill to the godown for counting."}>
      {(selectedImportId||manual)&&<button className={secondaryBtn} disabled={busy} onClick={()=>{if(batch && unsaved){draft.mutate(batch);return;}setSelectedImportId(null);setManual(false)}}><ArrowLeft size={18}/>{tr("Back to invoices")}</button>}
    </PageHeader>
    <ErrorText error={suppliers.error??imports.error??importDetail.error}/>
    {importDetail.isLoading&&<Loading/>}
    {(approveImport.isSuccess||addInvoice.isSuccess)&&!selectedImportId&&!manual&&<p className="rounded-xl bg-green-100 p-4 font-medium text-green-800" role="status">{tr("Invoice sent to the godown for counting.")}</p>}
    {(suppliersOnly||manual)&&<details open={suppliersOnly}><summary>Suppliers · add or view</summary>
      <Card><form onSubmit={(event:FormEvent)=>{event.preventDefault();addSupplier.mutate()}} className="flex flex-wrap items-end gap-3">
        <Field label="New supplier"><input value={supplierName} onChange={event=>setSupplierName(event.target.value)} className={inputClass}/></Field>
        <button disabled={!supplierName.trim()||addSupplier.isPending} className={primaryBtn}>{tr("Add supplier")}</button><ErrorText error={addSupplier.error}/>
      </form>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">{suppliers.data?.map(s=><Link key={s.id} to={"/suppliers/"+s.id} className="flex items-center justify-between rounded-lg border border-gray-200 p-4 font-medium text-green-800 hover:bg-green-50">{s.name}<ChevronRight size={18}/></Link>)}</div></Card>
    </details>}
    {!suppliersOnly && !manual && !selectedImportId && <>
      <Card className="space-y-4">
        <h2 className="text-lg font-semibold">{tr("Add an invoice")}</h2>
        <form onSubmit={e=>{e.preventDefault();uploadInvoice.mutate()}} className="space-y-4">
          <label className="relative flex cursor-pointer flex-col items-center rounded-xl border-2 border-dashed border-green-300 bg-green-50 px-4 py-7 text-center focus-within:ring-2 focus-within:ring-green-600 hover:bg-green-100">
            <FileUp className="mb-2 text-green-700" size={32}/>
            <span className="max-w-full break-words text-lg font-semibold text-green-800">{files.length>1?files.length+" files":file?.name??tr("Choose a PDF or photo")}</span>
            <span className="mt-1 text-sm text-gray-600">{tr(file?"Tap to choose another file":"Excel and CSV also work · Up to 30 MB")}</span>
            <input aria-label={tr("Invoice file")} className="absolute inset-0 w-full cursor-pointer opacity-0" disabled={uploadInvoice.isPending} multiple type="file" accept=".xlsx,.csv,.pdf,.jpg,.jpeg,.png,.webp,.tiff" onChange={e=>{setFiles(Array.from(e.target.files??[]));setDocument(null);uploadInvoice.reset()}}/>
          </label>
          {files.length===1&&file&&/\.(csv|xlsx)$/i.test(file.name)&&<Field label="Original PDF or photo (optional)"><input className={inputClass} type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" onChange={e=>setDocument(e.target.files?.[0]??null)}/></Field>}
          <div className="flex flex-wrap items-center gap-3">
            {uploadInvoice.isPending && <p role="status" className="w-full break-all text-green-800">{progress}</p>}
            {!file&&<label className={primaryBtn+" relative cursor-pointer"}><Camera size={20}/>{tr("Take photo")}<input type="file" capture="environment" aria-label={tr("Take invoice photo")} accept="image/jpeg,image/png" className="absolute inset-0 w-full cursor-pointer opacity-0" onChange={e=>{setFiles(Array.from(e.target.files??[]));setDocument(null);uploadInvoice.reset()}}/></label>}
            {file&&<button className={primaryBtn} disabled={uploadInvoice.isPending}>{tr(uploadInvoice.isPending?"Reading invoice…":"Review invoice")}</button>}
            <button className={secondaryBtn} type="button" disabled={uploadInvoice.isPending} onClick={()=>setManual(true)}><PencilLine size={18}/>{tr("Enter manually")}</button>
            <a href="/api/purchases/imports/template" className="flex items-center gap-2 text-sm font-medium text-green-700 hover:underline sm:ml-auto"><Download size={17}/>{tr("Excel template")}</a>
          </div>
          <p className="text-sm text-gray-600">{tr("No SKU? Fill in Description and Quantity on the invoice sheet.")}</p>
          <ErrorText error={uploadInvoice.error}/>
        </form>
      </Card>
      {waiting.length>0&&<Card><h2 className="mb-3 font-semibold">{tr("Waiting for review")}</h2>
        {waiting.map(b=><button disabled={uploadInvoice.isPending} key={b.id} onClick={()=>setSelectedImportId(b.id)} className="flex w-full items-center justify-between gap-3 border-t border-gray-100 py-3 text-left font-medium text-green-700"><span className="truncate">{b.invoiceNumber&&b.invoiceNumber+" · "}{b.sourceName}</span><ChevronRight size={19}/></button>)}
      </Card>}
          <Card><h2 className="mb-4 font-semibold">{tr("Invoice history")}</h2><div className="space-y-3">{invoices.data?.map((invoice) => <div key={invoice.id} className="rounded-lg border border-gray-200 p-4"><div className="flex justify-between gap-2"><p className="font-medium">{invoice.supplier.name} · Invoice {invoice.invoiceNumber} · {invoice.invoiceDate?.slice(0,10)} · {invoice.destinationGodown?.name ?? "godown not assigned"}</p><Badge tone={invoice.status === "RECEIVED" ? "green" : invoice.status === "CLOSED" ? "gray" : "amber"}>{invoice.status.replaceAll("_", " ")}</Badge></div>{invoice.originalDocumentKey && <a className="text-sm text-green-800 underline" href={`/api/purchases/invoices/${invoice.id}/document`} target="_blank" rel="noreferrer">{tr("View original invoice")}</a>}<details className="mt-2 text-sm"><summary>{invoice.lines.length} items · {invoice.lines.reduce((n,l)=>n+l.outstandingQuantity,0)} units pending delivery</summary>{invoice.lines.map((line) => <p key={line.id} className="mt-2 text-sm text-gray-600">{line.lineType === "CHARGE" ? (line.description ?? "Non-stock charge") : `${line.variant?.product.name ?? line.newModel?.name ?? line.description ?? "Unknown product"} (${line.variant?.sku ?? (line.newModel ? "New model · pending count" : "variant unavailable")})`}{line.unitCost && <strong> · {tr("Buy ₹")}{line.unitCost}</strong>} · {tr("Invoiced")} {line.invoiceQuantity}, approved physical {line.approvedPhysicalQuantity}, pending {line.pendingPhysicalQuantity}, stock added {line.approvedStockQuantity}, outstanding {line.outstandingQuantity}{line.hasDiscrepancy ? " · discrepancy flagged" : ""}</p>)}</details>{invoice.closureNote && <p className="mt-2 text-sm text-gray-600">Resolved by {invoice.closedBy?.name}: {invoice.closureNote}</p>}{admin && invoice.status !== "CLOSED" && invoice.lines.some((line) => line.lineType === "STOCK" && line.outstandingQuantity > 0) && <button disabled={closeInvoice.isPending} onClick={() => { const reason = window.prompt("How was the outstanding invoice quantity resolved?"); if (reason?.trim()) closeInvoice.mutate({ id: invoice.id, reason: reason.trim() }); }} className="mt-3 rounded-lg border px-3 py-2 text-sm">Close outstanding balance</button>}</div>)}</div><ErrorText error={closeInvoice.error} /><ErrorText error={invoices.error} /></Card>
    </>}
    {batch&&<>
      <InvoiceReview key={batch.id} batch={batch} suppliers={suppliers.data??[]} change={setBatch} edit={setBatchLine} editMany={editMany} busy={busy}
        add={()=>addImportLine.mutate(batch.id)} create={(input,done)=>createExtractedSupplier.mutate(input,{onSuccess:done})}
        save={()=>draft.mutate(batch)} approve={()=>approveImport.mutate(batch)} reject={()=>rejectImport.mutate(batch.id)}/>
      <ErrorText error={draft.error??createExtractedSupplier.error??addImportLine.error??approveImport.error??rejectImport.error}/>
    </>}
    {manual&&<Card><h2 className="mb-4 font-semibold">{tr("1. Check the bill")}</h2><form onSubmit={(event: FormEvent) => { event.preventDefault(); if(!invalidPrice && !addInvoice.isPending) addInvoice.mutate(); }} className="space-y-4"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Field label="Supplier"><select required value={supplierId} onChange={(event) => setSupplierId(event.target.value)} className={inputClass}><option value="">{tr("Choose supplier")}</option>{suppliers.data?.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></Field><Field label="Invoice number"><input required value={invoiceNumber} onChange={(event) => setInvoiceNumber(event.target.value)} className={inputClass} /></Field><Field label="Invoice date"><input type="date" value={invoiceDate} onChange={(event) => setInvoiceDate(event.target.value)} className={inputClass} /></Field><GodownSelect label="Destination godown" value={invoiceGodownId} onChange={setInvoiceGodownId} /></div><details><summary>{tr("Bill total and tax")}</summary><div className="grid gap-3 sm:grid-cols-2"><Field label="Subtotal"><input value={financials.subtotal} onChange={(event) => setFinancials({ ...financials, subtotal: event.target.value })} className={inputClass} /></Field><Field label="Tax total"><input value={financials.taxTotal} onChange={(event) => setFinancials({ ...financials, taxTotal: event.target.value })} className={inputClass} /></Field><Field label="Discount total"><input value={financials.discountTotal} onChange={(event) => setFinancials({ ...financials, discountTotal: event.target.value })} className={inputClass} /></Field><Field label="Invoice total"><input value={financials.invoiceTotal} onChange={(event) => setFinancials({ ...financials, invoiceTotal: event.target.value })} className={inputClass} /></Field></div></details>
      <h2 className="font-semibold">{tr("2. Check the items")}</h2>
      {canPrice && <p className="text-sm text-gray-600">{tr("Buy is the supplier rate per piece. Leave Sell blank to keep the current price.")}</p>}
      {invoiceLines.map((line,index)=>{
        const change=(patch:Partial<InvoiceDraftLine>)=>setInvoiceLines(current=>current.map((entry,i)=>i===index?{...entry,...patch}:entry));
        return <div key={index} className="grid gap-3 rounded-xl border border-gray-200 p-3 lg:grid-cols-2 lg:items-center">
          <VariantPicker value={line.variantId} onChange={(variantId,option)=>change({variantId,current:option?.listPrice??null,sellingPrice:""})}/>
          <InvoiceAmounts current={line.current} values={{quantity:line.invoiceQuantity,unitCost:line.unitCost,sellingPrice:line.sellingPrice??""}}
            change={({quantity,...rest})=>change({...rest,...(quantity!==undefined && {invoiceQuantity:quantity})})}/>
          {invoiceLines.length>1 && <button type="button" onClick={()=>setInvoiceLines(current=>current.filter((_,i)=>i!==index))}
            className="min-h-11 justify-self-start text-red-700 underline">{tr("Remove")}</button>}
        </div>;
      })}
      {invalidPrice && <p role="alert" className="text-red-700">{tr("Check the prices. Use rupees and up to two decimal places.")}</p>}
      <p>{tr("Stock stays the same until you approve the physical count.")}</p>
      <div className="flex flex-wrap gap-2"><button type="button" onClick={() => setInvoiceLines((current) => [...current, { variantId: null, invoiceQuantity: "", unitCost: "" }])} className="rounded-lg border px-4 py-2 text-sm">{tr("Add item")}</button><button disabled={invalidPrice || addInvoice.isPending || !supplierId || !invoiceGodownId || invoiceLines.some((line) => !line.variantId || Number(line.invoiceQuantity) < 1)} className={primaryBtn}>{tr("Send for counting")}</button></div><ErrorText error={addInvoice.error} /></form></Card>}
  </div>;
}
