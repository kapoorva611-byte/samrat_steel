import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useAuth } from "../auth";
import { Badge, Card, ErrorText, Field, PageHeader, inputClass, primaryBtn } from "../components/ui";

type SupplierProfile = {
  id: number; name: string; address: string | null; phone: string | null; email: string | null; gstin: string | null;
  invoices: {
    id: number; invoiceNumber: string; invoiceDate: string | null; status: string; destinationGodown: { name: string } | null;
    resolutions: { invoiceLineId: number | null; quantityResolved: number; note: string }[];
    lines: {
      id: number; lineType: string; description: string | null; invoiceQuantity: number; unitCost: string | null; lineTotal: string | null;
      variant: { sku: string; product: { name: string } } | null;
      receiptLines: { physicallyReceivedQty: number; usableQty: number; damagedQty: number; rejectedQty: number; shortageQty: number; approvedQty: number | null; note: string | null; goodsReceipt: { status: string; submittedAt: string; submittedBy: { name: string }; decidedBy: { name: string } | null } }[];
    }[];
  }[];
};

export default function SupplierProfilePage() {
  const { id = "" } = useParams();
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const queryKey = ["supplier-profile", id];
  const supplier = useQuery({ queryKey, queryFn: () => api<SupplierProfile>(`/purchases/suppliers/${id}`) });
  const [draft, setDraft] = useState({ name: "", address: "", phone: "", email: "", gstin: "" });
  useEffect(() => {
    if (supplier.data) setDraft({ name: supplier.data.name, address: supplier.data.address ?? "", phone: supplier.data.phone ?? "", email: supplier.data.email ?? "", gstin: supplier.data.gstin ?? "" });
  }, [supplier.data]);
  const update = useMutation({ mutationFn: () => api(`/purchases/suppliers/${id}`, { method: "PATCH", body: { name: draft.name, address: draft.address || null, phone: draft.phone || null, email: draft.email || null, gstin: draft.gstin || null } }), onSuccess: async () => { await queryClient.invalidateQueries({ queryKey }); await queryClient.invalidateQueries({ queryKey: ["suppliers"] }); } });

  if (supplier.isLoading) return <p className="py-8 text-sm text-gray-500">Loading supplier…</p>;
  if (!supplier.data) return <div><Link to="/purchases" className="text-sm text-green-800 underline">Back to purchases</Link><ErrorText error={supplier.error ?? new Error("Supplier not found")} /></div>;
  const record = supplier.data;
  return <div className="space-y-6"><PageHeader title={record.name} subtitle="Supplier profile and purchase history"><Link to="/purchases" className="text-sm text-green-800 underline">Back to purchases</Link></PageHeader>
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]"><Card><h2 className="mb-4 font-semibold">Verified supplier details</h2>{can("purchases.manage") ? <form onSubmit={(event) => { event.preventDefault(); update.mutate(); }} className="space-y-3"><Field label="Business name"><input required value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} className={inputClass} /></Field><Field label="Address"><textarea value={draft.address} onChange={(event) => setDraft({ ...draft, address: event.target.value })} className={inputClass} rows={3} /></Field><Field label="Phone"><input value={draft.phone} onChange={(event) => setDraft({ ...draft, phone: event.target.value })} className={inputClass} /></Field><Field label="Email"><input type="email" value={draft.email} onChange={(event) => setDraft({ ...draft, email: event.target.value })} className={inputClass} /></Field><Field label="GSTIN"><input value={draft.gstin} onChange={(event) => setDraft({ ...draft, gstin: event.target.value.toUpperCase() })} className={inputClass} maxLength={15} /></Field><button disabled={update.isPending} className={primaryBtn}>Save verified details</button><ErrorText error={update.error} /></form> : <dl className="space-y-3 text-sm"><dt className="font-medium">Address</dt><dd>{record.address ?? "Not recorded"}</dd><dt className="font-medium">Phone</dt><dd>{record.phone ?? "Not recorded"}</dd><dt className="font-medium">Email</dt><dd>{record.email ?? "Not recorded"}</dd><dt className="font-medium">GSTIN</dt><dd>{record.gstin ?? "Not recorded"}</dd></dl>}</Card>
      <Card><h2 className="mb-4 font-semibold">Purchase history</h2>{record.invoices.length === 0 && <p className="text-sm text-gray-500">No invoices are recorded for this supplier in your accessible godowns.</p>}<div className="space-y-4">{record.invoices.map((invoice) => <div key={invoice.id} className="rounded-lg border p-3"><div className="flex flex-wrap items-center justify-between gap-2"><div><p className="font-medium">Invoice {invoice.invoiceNumber}</p><p className="text-sm text-gray-500">{invoice.invoiceDate ? new Date(invoice.invoiceDate).toLocaleDateString() : "Date not recorded"} · {invoice.destinationGodown?.name ?? "Godown unassigned"}</p></div><Badge tone={invoice.status === "RECEIVED" ? "green" : invoice.status === "CLOSED" ? "gray" : "amber"}>{invoice.status.replaceAll("_", " ")}</Badge></div><div className="mt-3 space-y-3">{invoice.lines.map((line) => { const relevantReceipts = line.receiptLines.filter((receipt) => receipt.goodsReceipt.status !== "REJECTED"); const physicallyReceived = relevantReceipts.reduce((sum, receipt) => sum + receipt.physicallyReceivedQty, 0); const approved = relevantReceipts.reduce((sum, receipt) => sum + (receipt.approvedQty ?? 0), 0); const resolved = invoice.resolutions.filter((resolution) => resolution.invoiceLineId === line.id).reduce((sum, resolution) => sum + resolution.quantityResolved, 0); const outstanding = line.lineType === "STOCK" ? Math.max(0, line.invoiceQuantity - physicallyReceived - resolved) : 0; return <div key={line.id} className="border-t pt-3 text-sm"><p className="font-medium">{line.variant ? `${line.variant.product.name} · ${line.variant.sku}` : line.description ?? "Non-stock charge"}</p><p className="mt-1 text-gray-600">Invoiced {line.invoiceQuantity} · physically received {physicallyReceived} · admin-approved {approved} · outstanding {outstanding} · purchase price {line.unitCost ?? "not recorded"}{line.lineTotal ? ` · line total ${line.lineTotal}` : ""}</p>{line.receiptLines.map((receipt, index) => <p key={index} className="mt-1 text-xs text-gray-500">Receipt {receipt.goodsReceipt.status.toLowerCase()} · submitted by {receipt.goodsReceipt.submittedBy.name} · usable {receipt.usableQty}, damaged {receipt.damagedQty}, rejected {receipt.rejectedQty}, short {receipt.shortageQty}{receipt.goodsReceipt.decidedBy ? ` · decided by ${receipt.goodsReceipt.decidedBy.name}` : ""}{receipt.note ? ` · ${receipt.note}` : ""}</p>)}</div>; })}</div></div>)}</div></Card></div>
  </div>;
}
