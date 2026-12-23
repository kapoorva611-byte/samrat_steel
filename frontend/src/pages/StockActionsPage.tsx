import { useEffect, useState, type FormEvent } from "react";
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
  return useMutation({ mutationFn: (body: unknown) => api(path, { method: "POST", body }), onSuccess: () => client.invalidateQueries() });
}
function AvailabilityBox({ variantId }: { variantId: number | null }) {
  const { data } = useQuery({ queryKey: ["availability", variantId], queryFn: () => api<Availability>(`/stock/availability/${variantId}`), enabled: variantId !== null });
  if (!variantId || !data) return null;
  return <div className="rounded-lg bg-green-50 p-3 text-sm"><p className="font-medium text-green-900">Approved stock: {data.total} in total</p><ul className="mt-1 text-gray-700">{data.godowns.map((godown) => <li key={godown.godownId}>{godown.godown}: {godown.quantity}</li>)}</ul></div>;
}
function QuantityField({ value, onChange, label = "Quantity" }: { value: string; onChange: (value: string) => void; label?: string }) {
  return <Field label={label}><input required type="number" min="1" step="1" value={value} onChange={(event) => onChange(event.target.value)} className={inputClass}/></Field>;
}
function ReceiveForm() {
  const [variantId, setVariantId] = useState<number | null>(null); const [godownId, setGodownId] = useState(""); const [quantity, setQuantity] = useState(""); const [note, setNote] = useState(""); const mutation = useAction("/stock/receipts");
  function submit(event: FormEvent) { event.preventDefault(); if (!variantId || !godownId) return; mutation.mutate({ variantId, godownId: Number(godownId), quantity: Number(quantity), note: note.trim() || undefined }, { onSuccess: () => { setQuantity(""); setNote(""); } }); }
  return <form onSubmit={submit} className="space-y-4"><VariantPicker value={variantId} onChange={setVariantId}/><GodownSelect label="Received into" value={godownId} onChange={setGodownId}/><QuantityField value={quantity} onChange={setQuantity}/><Field label="Delivery reference / note"><input value={note} onChange={(event) => setNote(event.target.value)} className={inputClass}/></Field><button type="submit" disabled={mutation.isPending || !variantId || !godownId} className={primaryBtn}>{mutation.isPending ? "Saving..." : "Receive verified stock"}</button><ErrorText error={mutation.error}/></form>;
}
function TransferForm() {
  const destinations = useQuery({ queryKey: ["transfer-destinations"], queryFn: () => api<{ id: number; name: string }[]>("/godowns/destinations") });
  const [variantId, setVariantId] = useState<number | null>(null); const [fromId, setFromId] = useState(""); const [toId, setToId] = useState(""); const [quantity, setQuantity] = useState(""); const [note, setNote] = useState(""); const mutation = useAction("/stock/transfers");
  function submit(event: FormEvent) { event.preventDefault(); if (!variantId || !fromId || !toId) return; mutation.mutate({ variantId, fromGodownId: Number(fromId), toGodownId: Number(toId), quantity: Number(quantity), note: note.trim() || undefined }, { onSuccess: () => { setQuantity(""); setNote(""); } }); }
  return <form onSubmit={submit} className="space-y-4"><VariantPicker value={variantId} onChange={setVariantId}/><AvailabilityBox variantId={variantId}/><div className="grid gap-4 sm:grid-cols-2"><GodownSelect label="From your assigned godown" value={fromId} onChange={setFromId}/><Field label="Destination godown"><select required value={toId} onChange={(event) => setToId(event.target.value)} className={inputClass}><option value="">Choose a destination</option>{destinations.data?.map((godown) => <option key={godown.id} value={godown.id}>{godown.name}</option>)}</select></Field></div><QuantityField value={quantity} onChange={setQuantity}/><Field label="Note (optional)"><input value={note} onChange={(event) => setNote(event.target.value)} className={inputClass}/></Field><p className="text-sm text-gray-500">Starting a transfer does not change stock. Source stock is deducted at dispatch; destination stock is added only after the receiving manager confirms the count.</p><button type="submit" disabled={mutation.isPending || !variantId || !fromId || !toId || fromId === toId} className={primaryBtn}>{mutation.isPending ? "Starting..." : "Start transfer"}</button><ErrorText error={destinations.error}/><ErrorText error={mutation.error}/></form>;
}
function AdjustForm() {
  const [variantId, setVariantId] = useState<number | null>(null); const [godownId, setGodownId] = useState(""); const [kind, setKind] = useState("DAMAGE"); const [quantity, setQuantity] = useState(""); const [note, setNote] = useState(""); const mutation = useAction("/stock/adjustments");
  function submit(event: FormEvent) { event.preventDefault(); if (!variantId || !godownId) return; const amount = Number(quantity); mutation.mutate({ variantId, godownId: Number(godownId), quantityChange: kind === "UP" ? amount : -amount, reason: kind === "DAMAGE" ? "DAMAGE" : "ADJUSTMENT", note: note.trim() }, { onSuccess: () => { setQuantity(""); setNote(""); } }); }
  return <form onSubmit={submit} className="space-y-4"><VariantPicker value={variantId} onChange={setVariantId}/><AvailabilityBox variantId={variantId}/><GodownSelect label="Godown" value={godownId} onChange={setGodownId}/><Field label="What happened?"><select value={kind} onChange={(event) => setKind(event.target.value)} className={inputClass}><option value="DAMAGE">Damaged stock (reduce)</option><option value="DOWN">Count correction: fewer than recorded (reduce)</option><option value="UP">Count correction: more than recorded (increase)</option></select></Field><QuantityField value={quantity} onChange={setQuantity}/><Field label="Reason (required)"><input required value={note} onChange={(event) => setNote(event.target.value)} className={inputClass}/></Field><button type="submit" disabled={mutation.isPending || !variantId || !godownId} className={primaryBtn}>{mutation.isPending ? "Saving..." : "Save adjustment"}</button><ErrorText error={mutation.error}/></form>;
}
function TransferCard({ transfer, canReceive, canDispatch }: { transfer: StockTransfer; canReceive: boolean; canDispatch: boolean }) {
  const client = useQueryClient(); const outstanding = transfer.dispatchedQuantity - transfer.receivedQuantity - transfer.writtenOffQuantity;
  const [quantity, setQuantity] = useState(String(outstanding)); const [note, setNote] = useState(""); useEffect(() => setQuantity(String(outstanding)), [outstanding]);
  const invalidate = () => { void client.invalidateQueries({ queryKey: ["stock-transfers"] }); void client.invalidateQueries({ queryKey: ["stock-summary"] }); void client.invalidateQueries({ queryKey: ["dashboard"] }); void client.invalidateQueries({ queryKey: ["movements"] }); };
  const receipt = useMutation({ mutationFn: () => api(`/stock/transfers/${transfer.id}/receipts`, { method: "POST", body: { quantity: Number(quantity), note: note.trim() || undefined } }), onSuccess: invalidate });
  const dispatch = useMutation({ mutationFn: () => api(`/stock/transfers/${transfer.id}/dispatch`, { method: "POST", body: { quantity: transfer.quantity } }), onSuccess: invalidate });
  return <Card><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-semibold">{transfer.variant.product.name} ({variantLabel(transfer.variant)})</p><p className="text-sm text-gray-600">{transfer.fromGodown.name} to {transfer.toGodown.name} · requested {transfer.quantity}, dispatched {transfer.dispatchedQuantity}, received {transfer.receivedQuantity}, unresolved {outstanding}</p><p className="text-xs text-gray-500">Transfer #{transfer.id} · {formatDate(transfer.requestedAt)} · initiated by {transfer.requestedBy.name}{transfer.dispatchedBy ? ` · dispatched by ${transfer.dispatchedBy.name}` : ""}{transfer.note ? ` · ${transfer.note}` : ""}</p></div><Badge tone={transfer.status === "COMPLETED" ? "green" : "amber"}>{transfer.status.replaceAll("_", " ")}</Badge></div>
    {transfer.receipts.length > 0 && <ul className="mt-3 border-t border-gray-100 pt-2 text-xs text-gray-600">{transfer.receipts.map((row) => <li key={row.id}>{row.quantity} received by {row.receivedBy.name} · {formatDate(row.receivedAt)}{row.discrepancyQuantity > 0 ? ` · discrepancy ${row.discrepancyQuantity}: ${row.discrepancyNote}` : ""}{row.note ? ` · ${row.note}` : ""}</li>)}</ul>}
    {canDispatch && transfer.status === "INITIATED" && <div className="mt-4 border-t border-gray-100 pt-4"><button disabled={dispatch.isPending} onClick={() => dispatch.mutate()} className={primaryBtn}>{dispatch.isPending ? "Dispatching..." : `Confirm dispatch of ${transfer.quantity}`}</button><ErrorText error={dispatch.error}/></div>}
    {canReceive && outstanding > 0 && transfer.status !== "INITIATED" && <form onSubmit={(event) => { event.preventDefault(); receipt.mutate(); }} className="mt-4 grid gap-3 border-t border-gray-100 pt-4 sm:grid-cols-[9rem_1fr_auto] sm:items-end"><QuantityField label="Count received" value={quantity} onChange={setQuantity}/><Field label="Receipt note / discrepancy explanation (required for a short count)"><input value={note} onChange={(event) => setNote(event.target.value)} className={inputClass}/></Field><button disabled={receipt.isPending || Number(quantity) < 1 || Number(quantity) > outstanding || (Number(quantity) < outstanding && !note.trim())} className={primaryBtn}>{receipt.isPending ? "Saving..." : "Confirm receipt"}</button><div className="sm:col-span-3"><p className="text-xs text-gray-500">A short count creates a pending discrepancy for admin review. Further receipt is paused until it is resolved.</p><ErrorText error={receipt.error}/></div></form>}
    {!canReceive && outstanding > 0 && transfer.status !== "INITIATED" && <p className="mt-3 text-sm text-gray-500">Awaiting physical receipt at {transfer.toGodown.name}.</p>}
  </Card>;
}
function TransfersPanel({ isAdmin, assignedIds, userId }: { isAdmin: boolean; assignedIds: number[]; userId?: number }) {
  const { data = [], isLoading, error } = useQuery({ queryKey: ["stock-transfers"], queryFn: () => api<StockTransfer[]>("/stock/transfers") });
  const [incomingOnly,setIncomingOnly]=useState(false);
  const incoming=data.filter(t=>(isAdmin||assignedIds.includes(t.toGodown.id)) && t.dispatchedQuantity>t.receivedQuantity+t.writtenOffQuantity);
  return <section className="mt-4"><div className="mb-3 flex flex-wrap gap-2">
    <button aria-pressed={!incomingOnly} onClick={()=>setIncomingOnly(false)} className={incomingOnly?secondaryBtn:primaryBtn}>All transfers</button>
    <button aria-pressed={incomingOnly} onClick={()=>setIncomingOnly(true)} className={incomingOnly?primaryBtn:secondaryBtn}>Incoming ({incoming.length})</button>
    </div>{isLoading && <Loading/>}<ErrorText error={error}/>{incomingOnly&&!incoming.length?<p>No goods on the way.</p>:data.length === 0 ? <EmptyState title="No transfers yet" hint="Started transfers will appear here."/> : <div className="space-y-3">{(incomingOnly?incoming:data).map((transfer) => <TransferCard key={transfer.id} transfer={transfer} canDispatch={isAdmin || assignedIds.includes(transfer.fromGodown.id)} canReceive={isAdmin || (transfer.requestedBy.id !== userId && assignedIds.includes(transfer.toGodown.id))}/>)}</div>}</section>;
}
export default function StockActionsPage() {
  const { can, user } = useAuth(); const isAdmin = can("stock.manage"); const godowns = useGodowns();
  const tabs = [...(isAdmin ? [{ key: "receive", label: "Receive verified stock" }] : []), ...(can("stock.transfer") ? [{ key: "transfer", label: "Transfer stock" }] : []), ...(isAdmin ? [{ key: "adjust", label: "Admin adjustment" }] : [])];
  const [tab, setTab] = useState<string | undefined>(tabs.find(item=>item.key==="transfer")?.key ?? tabs[0]?.key); const assignedIds = godowns.data?.map((godown) => godown.id) ?? [];
  if (tabs.length === 0) return <PageHeader title="Transfers and stock changes" subtitle="You do not have access to stock changes."/>;
  return <div className="max-w-3xl"><PageHeader title="Transfers" subtitle="Dispatch when goods leave. Confirm receipt when they arrive."/><details className="mb-4"><summary>{isAdmin?"New transfer or stock correction":"Start a transfer"}</summary><div className="mb-4 flex flex-wrap gap-2">{tabs.map((item) => <button key={item.key} onClick={() => setTab(item.key)} className={tab === item.key ? primaryBtn : secondaryBtn}>{item.label}</button>)}</div><Card>{tab === "receive" && isAdmin && <ReceiveForm/>}{tab === "transfer" && can("stock.transfer") && <TransferForm/>}{tab === "adjust" && isAdmin && <AdjustForm/>}</Card></details>{can("stock.transfer") && <TransfersPanel isAdmin={isAdmin} assignedIds={assignedIds} userId={user?.id}/>}</div>;
}
