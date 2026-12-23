import { useSearchParams } from "react-router-dom";
import { useText } from "../language";
import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useAuth } from "../auth";
import { useGodowns } from "../hooks";
import { formatDate, variantLabel } from "../format";
import type { StockTransfer } from "../types";
import VariantPicker from "../components/VariantPicker";
import GodownSelect from "../components/GodownSelect";
import { Badge, Card, EmptyState, ErrorText, Field, Loading, PageHeader, inputClass, primaryBtn, secondaryBtn } from "../components/ui";

type Availability = { total: number; godowns: { godownId: number; godown: string; quantity: number }[] };
function useAction(path: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) => api(path, { method: "POST", body }),
    onSuccess: () => client.invalidateQueries({predicate:q=>["stock-summary","stock-levels","availability","dashboard","products","variant-search","movements","transfers","stock-transfers"].includes(String(q.queryKey[0]))}),
  });
}
function AvailabilityBox({ variantId }: { variantId: number | null }) {
  const tr = useText();
  const { data } = useQuery({ queryKey: ["availability", variantId], queryFn: () => api<Availability>(`/stock/availability/${variantId}`), enabled: variantId !== null });
  if (!variantId || !data) return null;
  return <div className="rounded-lg bg-green-50 p-3 text-sm"><p className="font-medium text-green-900">{tr("Approved stock:")} {data.total} {tr("in total")}</p><ul className="mt-1 text-gray-700">{data.godowns.map((godown) => <li key={godown.godownId}>{godown.godown}: {godown.quantity}</li>)}</ul></div>;
}
function QuantityField({ value, onChange, label = "Quantity" }: { value: string; onChange: (value: string) => void; label?: string }) {
  return <Field label={label}><input required type="number" min="1" step="1" value={value} onChange={(event) => onChange(event.target.value)} className={inputClass}/></Field>;
}
function requestKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b=>b.toString(16).padStart(2,"0")).join("");
}
function ReceiveForm() {
  const tr = useText();
  const [variantId, setVariantId] = useState<number | null>(null); const [godownId, setGodownId] = useState(""); const [quantity, setQuantity] = useState(""); const [note, setNote] = useState(""); const client = useQueryClient();
  const [key, newKey] = useState(()=>requestKey());
  const mutation = useMutation({
    mutationFn:(body:unknown)=>api("/stock/receipts",{method:"POST",body,requestId:key}),
    onSuccess:()=>{newKey(requestKey());void client.invalidateQueries({predicate:q=>["stock-summary","stock-levels","availability","dashboard","products","variant-search","movements"].includes(String(q.queryKey[0]))});}
  });
  function submit(event: FormEvent) { event.preventDefault(); if (mutation.isPending || !variantId || !godownId) return; mutation.mutate({ variantId, godownId: Number(godownId), quantity: Number(quantity), note: note.trim() || undefined }, { onSuccess: () => { setQuantity(""); setNote(""); } }); }
  return <form onSubmit={submit} className="space-y-4"><VariantPicker value={variantId} onChange={setVariantId}/><GodownSelect label="Received into" value={godownId} onChange={setGodownId}/><QuantityField value={quantity} onChange={setQuantity}/><Field label="Delivery reference / note"><input value={note} onChange={(event) => setNote(event.target.value)} className={inputClass}/></Field><button type="submit" disabled={mutation.isPending || !variantId || !godownId} className={primaryBtn}>{mutation.isPending ? tr("Saving...") : tr("Receive verified stock")}</button><ErrorText error={mutation.error}/>{mutation.isSuccess && !quantity && <p role="status" className="text-green-800">{tr("Stock saved.")}</p>}</form>;
}
function TransferForm() {
  const tr = useText();
  const destinations = useQuery({ queryKey: ["transfer-destinations"], queryFn: () => api<{ id: number; name: string }[]>("/godowns/destinations") });
  const [variantId, setVariantId] = useState<number | null>(null); const [fromId, setFromId] = useState(""); const [toId, setToId] = useState(""); const [quantity, setQuantity] = useState(""); const [note, setNote] = useState(""); const mutation = useAction("/stock/transfers");
  function submit(event: FormEvent) { event.preventDefault(); if (mutation.isPending || !variantId || !fromId || !toId) return; mutation.mutate({ variantId, fromGodownId: Number(fromId), toGodownId: Number(toId), quantity: Number(quantity), note: note.trim() || undefined }, { onSuccess: () => { setQuantity(""); setNote(""); } }); }
  return <form onSubmit={submit} className="space-y-4"><VariantPicker value={variantId} onChange={setVariantId}/><AvailabilityBox variantId={variantId}/><div className="grid gap-4 sm:grid-cols-2"><GodownSelect label="From your assigned godown" value={fromId} onChange={setFromId}/><Field label="Destination godown"><select required value={toId} onChange={(event) => setToId(event.target.value)} className={inputClass}><option value="">{tr("Choose a destination")}</option>{destinations.data?.map((godown) => <option key={godown.id} value={godown.id}>{godown.name}</option>)}</select></Field></div><QuantityField value={quantity} onChange={setQuantity}/><Field label="Note (optional)"><input value={note} onChange={(event) => setNote(event.target.value)} className={inputClass}/></Field><p className="text-sm text-gray-500">{tr("Starting a transfer does not change stock. Source stock is deducted at dispatch; destination stock is added only after the receiving manager confirms the count.")}</p><button type="submit" disabled={mutation.isPending || !variantId || !fromId || !toId || fromId === toId} className={primaryBtn}>{mutation.isPending ? tr("Starting...") : tr("Start transfer")}</button><ErrorText error={destinations.error}/><ErrorText error={mutation.error}/>{mutation.isSuccess && !quantity && <p role="status" className="text-green-800">{tr("Transfer started. Confirm dispatch when goods leave.")}</p>}</form>;
}
function AdjustForm() {
  const tr = useText();
  const [variantId, setVariantId] = useState<number | null>(null); const [godownId, setGodownId] = useState(""); const [kind, setKind] = useState("DAMAGE"); const [quantity, setQuantity] = useState(""); const [note, setNote] = useState(""); const mutation = useAction("/stock/adjustments");
  function submit(event: FormEvent) { event.preventDefault(); if (mutation.isPending || !variantId || !godownId) return; const amount = Number(quantity); mutation.mutate({ variantId, godownId: Number(godownId), quantityChange: kind === "UP" ? amount : -amount, reason: kind === "DAMAGE" ? "DAMAGE" : "ADJUSTMENT", note: note.trim() }, { onSuccess: () => { setQuantity(""); setNote(""); } }); }
  return <form onSubmit={submit} className="space-y-4"><VariantPicker value={variantId} onChange={setVariantId}/><AvailabilityBox variantId={variantId}/><GodownSelect label="Godown" value={godownId} onChange={setGodownId}/><Field label="What happened?"><select value={kind} onChange={(event) => setKind(event.target.value)} className={inputClass}><option value="DAMAGE">{tr("Damaged stock (reduce)")}</option><option value="DOWN">{tr("Count correction: fewer than recorded (reduce)")}</option><option value="UP">{tr("Count correction: more than recorded (increase)")}</option></select></Field><QuantityField value={quantity} onChange={setQuantity}/><Field label="Reason (required)"><input required value={note} onChange={(event) => setNote(event.target.value)} className={inputClass}/></Field><button type="submit" disabled={mutation.isPending || !variantId || !godownId} className={primaryBtn}>{mutation.isPending ? tr("Saving...") : tr("Save adjustment")}</button><ErrorText error={mutation.error}/>{mutation.isSuccess && !quantity && <p role="status" className="text-green-800">{tr("Stock saved.")}</p>}</form>;
}
function TransferCard({ transfer, canReceive, canDispatch }: { transfer: StockTransfer; canReceive: boolean; canDispatch: boolean }) {
  const tr = useText();
  const client = useQueryClient(); const outstanding = transfer.dispatchedQuantity - transfer.receivedQuantity - transfer.writtenOffQuantity;
  const [quantity, setQuantity] = useState(String(outstanding)); const [note, setNote] = useState("");
  const invalidate = async () => {
    await Promise.all(["stock-transfers", "stock-summary", "dashboard", "movements", "availability", "products"]
      .map(key => client.invalidateQueries({ queryKey: [key] })));
  };
  const receipt = useMutation({ mutationFn: () => api(`/stock/transfers/${transfer.id}/receipts`, { method: "POST", body: { quantity: Number(quantity), note: note.trim() || undefined } }), onSuccess: invalidate });
  const dispatch = useMutation({ mutationFn: () => api(`/stock/transfers/${transfer.id}/dispatch`, { method: "POST", body: { quantity: transfer.quantity } }), onSuccess: invalidate });
  return <Card><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-semibold">{transfer.variant.product.name} ({variantLabel(transfer.variant)})</p><p className="text-sm text-gray-600">{transfer.fromGodown.name} → {transfer.toGodown.name} · {tr("requested")} {transfer.quantity}, {tr("dispatched")} {transfer.dispatchedQuantity}, {tr("received")} {transfer.receivedQuantity}, {tr("unresolved")} {outstanding}</p><p className="text-xs text-gray-500">{tr("Transfer #")}{transfer.id} · {formatDate(transfer.requestedAt)} · {tr("initiated by")} {transfer.requestedBy.name}{transfer.dispatchedBy ? ` · ${tr("dispatched by")} ${transfer.dispatchedBy.name}` : ""}{transfer.note ? ` · ${transfer.note}` : ""}</p></div><Badge tone={transfer.status === "COMPLETED" ? "green" : "amber"}>{tr(transfer.status).replaceAll("_", " ")}</Badge></div>
    {transfer.receipts.length > 0 && <ul className="mt-3 border-t border-gray-100 pt-2 text-xs text-gray-600">{transfer.receipts.map((row) => <li key={row.id}>{row.quantity} {tr("received by")} {row.receivedBy.name} · {formatDate(row.receivedAt)}{row.discrepancyQuantity > 0 ? ` · ${tr("discrepancy")} ${row.discrepancyQuantity}: ${row.discrepancyNote}` : ""}{row.note ? ` · ${row.note}` : ""}</li>)}</ul>}
    {canDispatch && transfer.status === "INITIATED" && <div className="mt-4 border-t border-gray-100 pt-4"><button disabled={dispatch.isPending} onClick={() => dispatch.mutate()} className={primaryBtn}>{dispatch.isPending ? tr("Dispatching...") : `${tr("Confirm dispatch of")} ${transfer.quantity}`}</button><ErrorText error={dispatch.error}/></div>}
    {canReceive && outstanding > 0 && transfer.status !== "INITIATED" && <form onSubmit={(event) => { event.preventDefault(); if (!receipt.isPending) receipt.mutate(); }} className="mt-4 grid gap-3 border-t border-gray-100 pt-4 sm:grid-cols-[9rem_1fr_auto] sm:items-end"><QuantityField label="Count received" value={quantity} onChange={setQuantity}/><Field label="Receipt note / discrepancy explanation (required for a short count)"><input value={note} onChange={(event) => setNote(event.target.value)} className={inputClass}/></Field><button disabled={receipt.isPending || Number(quantity) < 1 || Number(quantity) > outstanding || (Number(quantity) < outstanding && !note.trim())} className={primaryBtn}>{receipt.isPending ? tr("Saving...") : tr("Confirm receipt")}</button><div className="sm:col-span-3"><p className="text-xs text-gray-500">{tr("A short count creates a pending discrepancy for admin review. Further receipt is paused until it is resolved.")}</p><ErrorText error={receipt.error}/></div></form>}
    {!canReceive && outstanding > 0 && transfer.status !== "INITIATED" && <p className="mt-3 text-sm text-gray-500">{tr("Awaiting physical receipt at")} {transfer.toGodown.name}.</p>}
  </Card>;
}
function TransfersPanel({ isAdmin, assignedIds, userId }: { isAdmin: boolean; assignedIds: number[]; userId?: number }) {
  const tr = useText();
  const { data = [], isLoading, error } = useQuery({ queryKey: ["stock-transfers"], queryFn: () => api<StockTransfer[]>("/stock/transfers") });
  const [incomingOnly,setIncomingOnly]=useState(false);
  const incoming=data.filter(t=>(isAdmin||assignedIds.includes(t.toGodown.id)) && t.dispatchedQuantity>t.receivedQuantity+t.writtenOffQuantity);
  return <section className="mt-4"><div className="mb-3 flex flex-wrap gap-2">
    <button aria-pressed={!incomingOnly} onClick={()=>setIncomingOnly(false)} className={incomingOnly?secondaryBtn:primaryBtn}>{tr("All transfers")}</button>
    <button aria-pressed={incomingOnly} onClick={()=>setIncomingOnly(true)} className={incomingOnly?primaryBtn:secondaryBtn}>{tr("Incoming")} ({incoming.length})</button>
    </div>{isLoading && <Loading/>}<ErrorText error={error}/>{incomingOnly&&!incoming.length?<p>{tr("No goods on the way.")}</p>:data.length === 0 ? <EmptyState title={tr("No transfers yet")} hint="Started transfers will appear here."/> : <div className="space-y-3">{(incomingOnly?incoming:data).map((transfer) => <TransferCard key={[transfer.id, transfer.dispatchedQuantity, transfer.receivedQuantity, transfer.writtenOffQuantity].join("/")} transfer={transfer} canDispatch={isAdmin || assignedIds.includes(transfer.fromGodown.id)} canReceive={isAdmin || (transfer.requestedBy.id !== userId && transfer.dispatchedBy?.id !== userId && assignedIds.includes(transfer.toGodown.id))}/>)}</div>}</section>;
}
export default function StockActionsPage() {
  const tr = useText();
  const { can, user } = useAuth(); const isAdmin = can("stock.manage"); const godowns = useGodowns();
  const [params] = useSearchParams();
  const adding = isAdmin && params.has("receive");
  const tabs = [...(isAdmin ? [{ key: "receive", label: tr("Receive verified stock") }] : []), ...(can("stock.transfer") ? [{ key: "transfer", label: tr("Transfer stock") }] : []), ...(isAdmin ? [{ key: "adjust", label: tr("Admin adjustment") }] : [])];
  const [tab, setTab] = useState<string | undefined>(tabs.find(item=>item.key==="transfer")?.key ?? tabs[0]?.key); const assignedIds = godowns.data?.map((godown) => godown.id) ?? [];
  if (adding) return <div className="max-w-xl"><PageHeader title={tr("Add stock")} subtitle="Only enter goods you have counted."/><Card><ReceiveForm/></Card></div>;
  if (tabs.length === 0) return <PageHeader title={tr("Transfers and stock changes")} subtitle="You do not have access to stock changes."/>;
  return <div className="max-w-3xl"><PageHeader title={tr("Transfers")} subtitle="Dispatch when goods leave. Confirm receipt when they arrive."/><details className="mb-4"><summary>{isAdmin?tr("New transfer or stock correction"):tr("Start a transfer")}</summary><div className="mb-4 flex flex-wrap gap-2">{tabs.map((item) => <button key={item.key} onClick={() => setTab(item.key)} className={tab === item.key ? primaryBtn : secondaryBtn}>{tr(item.label)}</button>)}</div><Card>{tab === "receive" && isAdmin && <ReceiveForm/>}{tab === "transfer" && can("stock.transfer") && <TransferForm/>}{tab === "adjust" && isAdmin && <AdjustForm/>}</Card></details>{can("stock.transfer") && <TransfersPanel isAdmin={isAdmin} assignedIds={assignedIds} userId={user?.id}/>}</div>;
}
