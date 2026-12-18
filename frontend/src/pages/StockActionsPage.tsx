import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useAuth } from "../auth";
import VariantPicker from "../components/VariantPicker";
import GodownSelect from "../components/GodownSelect";
import { Card, ErrorText, Field, PageHeader, inputClass, primaryBtn } from "../components/ui";

type Availability = { total: number; godowns: { godownId: number; godown: string; quantity: number }[] };
function useAction(path: string) {
  const client = useQueryClient();
  return useMutation({ mutationFn: (body: unknown) => api(path, { method: "POST", body }), onSuccess: () => client.invalidateQueries() });
}
function AvailabilityBox({ variantId }: { variantId: number | null }) {
  const { data } = useQuery({ queryKey: ["availability", variantId], queryFn: () => api<Availability>(`/stock/availability/${variantId}`), enabled: variantId !== null });
  if (!variantId || !data) return null;
  return <div className="rounded-lg bg-green-50 p-3 text-sm"><p className="font-medium text-green-900">In stock now: {data.total} in total</p><ul className="mt-1 text-gray-700">{data.godowns.map((g) => <li key={g.godownId}>{g.godown}: {g.quantity}</li>)}</ul></div>;
}
function Result({ mutation }: { mutation: { isSuccess: boolean; error: unknown } }) { return <><ErrorText error={mutation.error}/>{mutation.isSuccess && <p className="mt-3 text-sm text-green-700">Saved.</p>}</>; }
function QuantityField({ value, onChange }: { value: string; onChange: (v: string) => void }) { return <Field label="Quantity"><input required type="number" min="1" step="1" value={value} onChange={(e) => onChange(e.target.value)} className={inputClass}/></Field>; }

function ReceiveForm() {
  const [variantId, setVariantId] = useState<number | null>(null); const [godownId, setGodownId] = useState(""); const [quantity, setQuantity] = useState(""); const [note, setNote] = useState(""); const mutation = useAction("/stock/receipts");
  function submit(e: FormEvent) { e.preventDefault(); if (!variantId) return; mutation.mutate({ variantId, godownId: Number(godownId), quantity: Number(quantity), note: note.trim() || undefined }, { onSuccess: () => { setQuantity(""); setNote(""); } }); }
  return <form onSubmit={submit} className="space-y-4"><VariantPicker value={variantId} onChange={setVariantId}/><AvailabilityBox variantId={variantId}/><GodownSelect label="Received into" value={godownId} onChange={setGodownId}/><QuantityField value={quantity} onChange={setQuantity}/><Field label="Note (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass}/></Field><button type="submit" disabled={mutation.isPending || !variantId} className={primaryBtn}>{mutation.isPending ? "Saving..." : "Receive stock"}</button><Result mutation={mutation}/></form>;
}
function TransferForm() {
  const [variantId, setVariantId] = useState<number | null>(null); const [fromId, setFromId] = useState(""); const [toId, setToId] = useState(""); const [quantity, setQuantity] = useState(""); const [note, setNote] = useState(""); const mutation = useAction("/stock/transfers");
  function submit(e: FormEvent) { e.preventDefault(); if (!variantId) return; mutation.mutate({ variantId, fromGodownId: Number(fromId), toGodownId: Number(toId), quantity: Number(quantity), note: note.trim() || undefined }, { onSuccess: () => { setQuantity(""); setNote(""); } }); }
  return <form onSubmit={submit} className="space-y-4"><VariantPicker value={variantId} onChange={setVariantId}/><AvailabilityBox variantId={variantId}/><div className="grid gap-4 sm:grid-cols-2"><GodownSelect label="From" value={fromId} onChange={setFromId}/><GodownSelect label="To" value={toId} onChange={setToId}/></div><QuantityField value={quantity} onChange={setQuantity}/><Field label="Note (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass}/></Field><button type="submit" disabled={mutation.isPending || !variantId} className={primaryBtn}>{mutation.isPending ? "Moving..." : "Transfer stock"}</button><Result mutation={mutation}/></form>;
}
function AdjustForm() {
  const [variantId, setVariantId] = useState<number | null>(null); const [godownId, setGodownId] = useState(""); const [kind, setKind] = useState("DAMAGE"); const [quantity, setQuantity] = useState(""); const [note, setNote] = useState(""); const mutation = useAction("/stock/adjustments");
  function submit(e: FormEvent) { e.preventDefault(); if (!variantId) return; const amount = Number(quantity); mutation.mutate({ variantId, godownId: Number(godownId), quantityChange: kind === "UP" ? amount : -amount, reason: kind === "DAMAGE" ? "DAMAGE" : "ADJUSTMENT", note: note.trim() }, { onSuccess: () => { setQuantity(""); setNote(""); } }); }
  return <form onSubmit={submit} className="space-y-4"><VariantPicker value={variantId} onChange={setVariantId}/><AvailabilityBox variantId={variantId}/><GodownSelect label="Godown" value={godownId} onChange={setGodownId}/><Field label="What happened?"><select value={kind} onChange={(e) => setKind(e.target.value)} className={inputClass}><option value="DAMAGE">Damaged stock (reduce)</option><option value="DOWN">Count correction: fewer than the system says (reduce)</option><option value="UP">Count correction: more than the system says (increase)</option></select></Field><QuantityField value={quantity} onChange={setQuantity}/><Field label="Reason (required)"><input required value={note} onChange={(e) => setNote(e.target.value)} className={inputClass}/></Field><button type="submit" disabled={mutation.isPending || !variantId} className={primaryBtn}>{mutation.isPending ? "Saving..." : "Save adjustment"}</button><Result mutation={mutation}/></form>;
}

export default function StockActionsPage() {
  const { can } = useAuth(); const tabs = [{ key: "receive", label: "Receive stock", permission: "stock.receive" }, { key: "transfer", label: "Transfer", permission: "stock.transfer" }, { key: "adjust", label: "Adjust", permission: "stock.adjust" }].filter((t) => can(t.permission));
  const [tab, setTab] = useState<string | undefined>(tabs[0]?.key);
  return <div className="max-w-2xl"><PageHeader title="Receive / Transfer / Adjust"/><div className="mb-4 flex gap-2">{tabs.map((t) => <button key={t.key} onClick={() => setTab(t.key)} className={`rounded-full px-4 py-1.5 text-sm ${tab === t.key ? "bg-green-700 text-white" : "bg-white text-gray-700 shadow-sm"}`}>{t.label}</button>)}</div><Card>{tab === "receive" && <ReceiveForm/>}{tab === "transfer" && <TransferForm/>}{tab === "adjust" && <AdjustForm/>}{tabs.length === 0 && <p className="text-gray-600">You do not have access to this page.</p>}</Card></div>;
}
