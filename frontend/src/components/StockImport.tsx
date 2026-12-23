import { useText } from "../language";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, apiUpload } from "../api";
import { Card, ErrorText, Field, inputClass, primaryBtn, secondaryBtn } from "./ui";
import GodownSelect from "./GodownSelect";

type Preview = { id:number|null; rows:{rowNumber:number;sku:string;product:string;current:number;quantity:number|null;result:number|null;error:string|null}[] };
export default function StockImport() {
  const tr = useText();
  const [godown,setGodown]=useState("");
  const [mode,setMode]=useState("");
  const [file,setFile]=useState<File|null>(null);
  const client=useQueryClient();
  const preview=useMutation({mutationFn:()=>{
    const data=new FormData();
    data.append("file",file!);
    data.append("godownId",godown);
    data.append("mode",mode);
    return apiUpload<Preview>("/stock/imports/preview",data);
  }});
  const approve=useMutation({mutationFn:(id:number)=>api<{imported:number}>(`/stock/imports/${id}/approve`,{method:"POST"}),
    onSuccess:()=>{
      preview.reset();
      for(const key of ["stock-summary","movements","availability","dashboard","products"]) void client.invalidateQueries({queryKey:[key]});
    }});
  function clear(){ preview.reset(); approve.reset() }
  return <Card className="mb-4"><h2 className="font-semibold text-green-800">{tr("Import stock from Excel/CSV")}</h2>
    <p className="my-3 text-sm">Opening balances are for uncounted items only. Add quantities increases an existing balance. For corrections, use Admin adjustment under Transfers.</p>
    <div className="flex flex-wrap items-center gap-3">
      <a href="/api/stock/imports/template?prefill=1" className={secondaryBtn}>{tr("Download with product SKUs")}</a>
      <a href="/api/stock/imports/template" className="text-sm text-green-800 underline">{tr("Download stock template")}</a>
    </div>
    <p className="mt-2 text-sm text-gray-600">{tr("In the filled sheet, enter quantities only. Leave uncounted items blank.")}</p>
    <fieldset disabled={preview.isPending||approve.isPending} className="my-3 flex flex-wrap items-end gap-3">
      <GodownSelect label="Destination godown" value={godown} onChange={value=>{clear();setGodown(value)}}/>
      <Field label="How to apply quantities"><select className={inputClass} value={mode} onChange={e=>{clear();setMode(e.target.value)}}>
        <option value="">{tr("Choose mode")}</option><option value="OPENING">{tr("Set opening balances")}</option><option value="ADD">{tr("Add quantities")}</option>
      </select></Field>
      <input aria-label={tr("Stock file")} type="file" accept=".csv,.xlsx" onChange={e=>{clear();setFile(e.target.files?.[0]??null)}}/>
      <button disabled={!file||!godown||!mode} className={secondaryBtn} onClick={()=>{approve.reset();preview.mutate()}}>{tr("Preview stock")}</button>
    </fieldset>
    {preview.data && <><div className="max-h-96 overflow-auto"><table className="w-full text-left text-sm"><thead><tr>{["Row","SKU","Product","Current","Imported","Result","Issue"].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead>
      <tbody>{preview.data.rows.map(r=><tr className="border-t" key={r.rowNumber}>{[r.rowNumber,r.sku,r.product,r.current,r.quantity,r.result,r.error].map((v,i)=><td className="p-2 last:text-red-700" key={i}>{v}</td>)}</tr>)}</tbody></table></div>
      {preview.data.id ? <button className={primaryBtn} disabled={approve.isPending} onClick={()=>approve.mutate(preview.data!.id!)}>{tr("Confirm stock import")}</button> : <p>{tr("Correct all flagged rows and preview again.")}</p>}</>}
    {approve.isSuccess && <p role="status">Stock updated for {approve.data.imported} rows.</p>}
    <ErrorText error={preview.error ?? approve.error}/>
  </Card>
}
