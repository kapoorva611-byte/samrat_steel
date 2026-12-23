import { useText } from "../language";
import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import ApprovalList from "../components/ApprovalList";
import { api } from "../api";
import { useAuth } from "../auth";
import { formatDate, variantLabel } from "../format";
import type { StockRequest } from "../types";
import VariantPicker from "../components/VariantPicker";
import GodownSelect from "../components/GodownSelect";
import { Badge, Card, EmptyState, ErrorText, Field, Loading, PageHeader, inputClass, primaryBtn, secondaryBtn } from "../components/ui";

function RequestReview({ request, onDecision, busy, onEdit }: {
  onEdit?: (quantity: string, rejection: string) => void;
  request: StockRequest;
  onDecision: (input: { id: number; body: { decision: "APPROVE"; approvedQuantity: number } | { decision: "REJECT"; rejectionReason: string } }) => void;
  busy: boolean;
}) {
  const tr = useText();
  const { can } = useAuth();
  const [quantity, setQuantity] = useState(String(request.quantity));
  const [rejectionReason, setRejectionReason] = useState("");
  return <Card className="border-amber-200">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="font-semibold text-gray-900">{request.type === "ADDITION" ? tr("Stock addition") : tr("Stock discrepancy")}: {request.variant.product.name} ({variantLabel(request.variant)})</p>
        <p className="text-sm text-gray-600">{request.quantity} {tr("usable requested")}{request.source === "CUSTOMER_RETURN" ? ` · ${request.damagedQuantity} ${tr("damaged recorded")} · ${tr("Customer return")}` : ""} · {request.godown.name} · {tr("requested by")} {request.requestedBy.name} · {formatDate(request.requestedAt)}</p>
        <p className="mt-2 text-sm text-gray-800">{request.reasonText}</p>
        <p className="text-sm text-gray-600">{request.note}</p>
      </div>
      <Badge tone={request.status === "PENDING" ? "amber" : request.status === "APPROVED" ? "green" : "gray"}>{request.status}</Badge>
    </div>
    {request.status === "PENDING" ? can("stock.manage") && <div className="mt-4 border-t border-gray-100 pt-4">
      <p className="mb-2 text-xs text-gray-500">{tr("Verify the physical count before approving. Approved quantity may be lower than requested.")}</p>
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr_auto_auto] sm:items-end">
        <Field label="Approve usable units"><input type="number" min={request.source === "CUSTOMER_RETURN" ? "0" : "1"} max={request.quantity} step="1" value={quantity} onChange={(event) => { setQuantity(event.target.value); onEdit?.(event.target.value, rejectionReason); }} className={inputClass}/></Field>
        <Field label="Reason if rejecting"><input value={rejectionReason} onChange={(event) => { setRejectionReason(event.target.value); onEdit?.(quantity, event.target.value); }} className={inputClass}/></Field>
        <button disabled={busy || !quantity || !Number.isInteger(Number(quantity)) || Number(quantity) < (request.source === "CUSTOMER_RETURN" ? 0 : 1) || Number(quantity) > request.quantity} onClick={() => onDecision({ id: request.id, body: { decision: "APPROVE", approvedQuantity: Number(quantity) } })} className={primaryBtn}>{tr("Approve count")}</button>
        <button disabled={busy || !rejectionReason.trim()} onClick={() => onDecision({ id: request.id, body: { decision: "REJECT", rejectionReason: rejectionReason.trim() } })} className={secondaryBtn}>{tr("Reject")}</button>
      </div>
    </div> : <p className="mt-3 border-t border-gray-100 pt-3 text-sm text-gray-600">{request.status === "APPROVED" ? `${tr("Approved")} ${request.approvedQuantity} ${tr("units by")} ${request.decidedBy?.name ?? tr("Admin")}. ${tr("Stock")} ${request.stockBefore} → ${request.stockAfter}.` : `${tr("Rejected by")} ${request.decidedBy?.name ?? tr("Admin")}: ${request.rejectionReason}`}</p>}
  </Card>;
}

export default function StockRequestsPage() {
  const tr = useText();
  const { can, user } = useAuth();
  const [edits, setEdits] = useState<Record<number, { quantity: string; rejection: string }>>({});
  const units = (r: StockRequest) => Number(edits[r.id]?.quantity ?? r.quantity);
  const admin = can("stock.manage");
  const manager = can("stock.request");
  const canReturn = can("returns.record");
  const client = useQueryClient();
  const [type, setType] = useState<"ADDITION" | "DISCREPANCY">("ADDITION");
  const [variantId, setVariantId] = useState<number | null>(null);
  const [godownId, setGodownId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [reasonText, setReasonText] = useState("");
  const [discrepancyReason, setDiscrepancyReason] = useState("COUNT_MISMATCH");
  const [note, setNote] = useState("");
  const [returnVariant, setReturnVariant] = useState<number|null>(null);
  const [returnLocation, setReturnLocation] = useState("");
  const [returnUsable, setReturnUsable] = useState("");
  const [returnDamaged, setReturnDamaged] = useState("");
  const [returnReason, setReturnReason] = useState("");
  const [returnNote, setReturnNote] = useState("");
  const requests = useQuery({ queryKey: ["stock-requests"], queryFn: () => api<StockRequest[]>("/stock/requests"), enabled: manager || admin || canReturn });
  const refresh = () => {
    for (const key of ["stock-requests", "stock-summary", "stock-levels", "dashboard", "movements", "availability", "products", "variant-search"]) void client.invalidateQueries({ queryKey: [key] });
  };
  const submit = useMutation({
    mutationFn: () => api<StockRequest>(type === "ADDITION" ? "/stock/requests/additions" : "/stock/requests/discrepancies", {
      method: "POST",
      body: { variantId, godownId: Number(godownId), quantity: Number(quantity), reasonText: reasonText.trim(), note: note.trim(), ...(type === "DISCREPANCY" ? { discrepancyReason } : {}) },
    }),
    onSuccess: () => { setVariantId(null); setQuantity(""); setReasonText(""); setNote(""); refresh(); },
  });
  const submitReturn = useMutation({
    mutationFn: () => api<StockRequest>("/stock/returns", { method: "POST", body: { variantId:returnVariant, godownId:Number(returnLocation), usableQuantity: Number(returnUsable || 0), damagedQuantity: Number(returnDamaged || 0), reasonText: returnReason.trim(), note: returnNote.trim() || undefined } }),
    onSuccess: () => { setReturnVariant(null); setReturnLocation(""); setReturnUsable(""); setReturnDamaged(""); setReturnReason(""); setReturnNote(""); refresh(); },
  });
  const decide = useMutation({
    mutationFn: (input: { id: number; body: { decision: "APPROVE"; approvedQuantity: number } | { decision: "REJECT"; rejectionReason: string } }) => api(`/stock/requests/${input.id}/decision`, { method: "POST", body: input.body }),
    onSuccess: refresh,
  });
  if (!manager && !admin && !canReturn) return <PageHeader title={tr("Stock requests")} subtitle="You do not have access to stock requests."/>;
  const pending = (requests.data ?? []).filter((request) => request.status === "PENDING");
  const history = (requests.data ?? []).filter((request) => request.status !== "PENDING");
  function submitForm(event: FormEvent) {
    event.preventDefault();
    if (!variantId || !godownId) return;
    if (!submit.isPending) submit.mutate();
  }
  return <div className="space-y-5">
    <PageHeader title={admin ? tr("Returns and stock approvals") : tr("Customer Returns")} subtitle={admin ? tr("Review physical counts before they change approved stock.") : tr("Stock changes only after approval.")}/>
    {manager && !admin && <details><summary className="cursor-pointer text-green-800">{tr("Report a stock difference")}</summary><Card><h2 className="mb-4 font-semibold text-gray-900">{tr("Submit a request")}</h2>
      <div className="mb-4 flex gap-2"><button onClick={() => setType("ADDITION")} className={type === "ADDITION" ? primaryBtn : secondaryBtn}>{tr("Extra stock found")}</button><button onClick={() => setType("DISCREPANCY")} className={type === "DISCREPANCY" ? primaryBtn : secondaryBtn}>{tr("Report discrepancy")}</button></div>
      <form onSubmit={submitForm} className="space-y-4">
        <VariantPicker value={variantId} onChange={setVariantId}/><GodownSelect label="Assigned godown" value={godownId} onChange={setGodownId}/>
        <Field label={type === "ADDITION" ? tr("Extra units physically counted") : tr("Units affected")}><input required type="number" min="1" step="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} className={inputClass}/></Field>
        {type === "DISCREPANCY" && <Field label="Discrepancy type"><select value={discrepancyReason} onChange={(event) => setDiscrepancyReason(event.target.value)} className={inputClass}><option value="DAMAGE">{tr("Damaged")}</option><option value="MISSING">{tr("Missing")}</option><option value="COUNT_MISMATCH">{tr("Count mismatch")}</option><option value="OTHER">{tr("Other")}</option></select></Field>}
        <Field label="Reason"><input required value={reasonText} onChange={(event) => setReasonText(event.target.value)} className={inputClass}/></Field>
        <Field label="Notes"><textarea required value={note} onChange={(event) => setNote(event.target.value)} className={inputClass}/></Field>
        <button disabled={submit.isPending || !variantId || !godownId} className={primaryBtn}>{submit.isPending ? tr("Submitting...") : tr("Submit for Admin review")}</button><ErrorText error={submit.error}/>{submit.isSuccess && !variantId && <p role="status">{tr("Request sent for approval.")}</p>}
      </form>
    </Card></details>}
    {canReturn && <Card><h2 className="mb-4 font-semibold text-gray-900">{tr("Record a customer return")}</h2>
      <form onSubmit={(event) => { event.preventDefault(); if (!submitReturn.isPending && returnVariant && returnReason.trim() && (Number(returnUsable) + Number(returnDamaged) > 0)) submitReturn.mutate(); }} className="space-y-4">
        <VariantPicker value={returnVariant} onChange={setReturnVariant}/><GodownSelect label="Return location" value={returnLocation} onChange={setReturnLocation}/>
        <div className="grid gap-4 sm:grid-cols-2"><Field label="Good pieces"><input type="number" min="0" step="1" value={returnUsable} onChange={(event) => setReturnUsable(event.target.value)} className={inputClass}/></Field><Field label="Damaged pieces"><input type="number" min="0" step="1" value={returnDamaged} onChange={(event) => setReturnDamaged(event.target.value)} className={inputClass}/></Field></div>
        <Field label="Return reason"><input required value={returnReason} onChange={(event) => setReturnReason(event.target.value)} className={inputClass}/></Field><Field label="Remarks (optional)"><textarea value={returnNote} onChange={(event) => setReturnNote(event.target.value)} className={inputClass}/></Field>
        <button disabled={submitReturn.isPending || !returnVariant || !returnReason.trim() || Number(returnUsable) + Number(returnDamaged) <= 0} className={primaryBtn}>{submitReturn.isPending ? tr("Submitting...") : tr("Send return for approval")}</button><ErrorText error={submitReturn.error}/>{submitReturn.isSuccess&&!returnVariant&&<p role="status" className="text-green-700">{tr("Return sent for approval.")}</p>}
      </form>
    </Card>}
    {requests.isLoading && <Loading/>}<ErrorText error={requests.error ?? decide.error}/>
    <section><h2 className="mb-3 font-semibold text-gray-900">{admin ? tr("Pending approval") : tr("Pending")}</h2>{pending.length === 0 ? <EmptyState title={tr("No pending requests")} hint={admin ? tr("New manager requests will appear here.") : tr("Your pending requests will appear here.")}/> : <ApprovalList items={pending} busy={decide.isPending} refresh={refresh}
        eligible={(r) => admin && r.requestedBy.id !== user?.id && !edits[r.id]?.rejection.trim() &&
          edits[r.id]?.quantity !== "" && Number.isInteger(units(r)) && units(r) >= (r.source === "CUSTOMER_RETURN" ? 0 : 1) && units(r) <= r.quantity}
        describe={(r) => r.variant.sku + " · " + r.godown.name + " · " + (r.type === "ADDITION" ? "+" : "−") + units(r)}
        approve={(r) => api("/stock/requests/" + r.id + "/decision", { method: "POST", body: { decision: "APPROVE", approvedQuantity: units(r) } })}>
        {(request, saving) => <RequestReview request={request} busy={saving || request.requestedBy.id === user?.id}
          onEdit={(quantity, rejection) => setEdits((all) => ({ ...all, [request.id]: { quantity, rejection } }))}
          onDecision={(input) => decide.mutate(input)}/>}
      </ApprovalList>}</section>
    <section><h2 className="mb-3 font-semibold text-gray-900">{tr("Decision history")}</h2>{history.length === 0 ? <EmptyState title={tr("No decisions yet")} hint="Approved and rejected requests will be listed here."/> : <div className="space-y-3">{history.map((request) => <RequestReview key={request.id} request={request} busy={false} onDecision={() => undefined}/>)}</div>}</section>
  </div>;
}
