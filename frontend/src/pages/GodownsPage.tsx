import { useText } from "../language";
import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { Godown } from "../types";
import Modal, { ConfirmDialog } from "../components/Modal";
import {
  Badge,
  Card,
  EmptyState,
  ErrorText,
  Field,
  Loading,
  PageHeader,
  inputClass,
  primaryBtn,
  secondaryBtn,
} from "../components/ui";

type GodownRow = Godown & { units: number; variantCount: number };

function EditDialog({ godown, onClose }: { godown: GodownRow; onClose: () => void }) {
  const tr = useText();
  const queryClient = useQueryClient();
  const [name, setName] = useState(godown.name);
  const [type, setType] = useState<Godown["type"]>(godown.type);
  const [address, setAddress] = useState(godown.address ?? "");
  const mutation = useMutation({
    mutationFn: () => api(`/godowns/${godown.id}`, { method: "PATCH", body: { name: name.trim(), type, address: address.trim() } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["godowns-overview"] });
      queryClient.invalidateQueries({ queryKey: ["godowns"] });
      onClose();
    },
  });
  function submit(event: FormEvent) { event.preventDefault(); mutation.mutate(); }
  return <Modal open onClose={onClose} title={tr("Edit godown")}>
    <form onSubmit={submit} className="space-y-4">
      <Field label="Name"><input required value={name} onChange={(event) => setName(event.target.value)} className={inputClass}/></Field>
      <Field label="Location type"><select value={type} onChange={(event) => setType(event.target.value as Godown["type"])} className={inputClass}><option value="GODOWN">{tr("Godown")}</option><option value="SHOWROOM">{tr("Showroom")}</option></select></Field>
      <Field label="Address or note (optional)"><input value={address} onChange={(event) => setAddress(event.target.value)} className={inputClass}/></Field>
      <ErrorText error={mutation.error}/>
      <div className="flex justify-end gap-3 pt-2"><button type="button" onClick={onClose} className={secondaryBtn}>{tr("Cancel")}</button><button type="submit" disabled={mutation.isPending} className={primaryBtn}>{mutation.isPending ? tr("Saving...") : tr("Save")}</button></div>
    </form>
  </Modal>;
}

export default function GodownsPage() {
  const tr = useText();
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ["godowns-overview"],
    queryFn: () => api<GodownRow[]>("/godowns/overview"),
  });
  const [name, setName] = useState("");
  const [type, setType] = useState<Godown["type"]>("GODOWN");
  const [address, setAddress] = useState("");
  const [editing, setEditing] = useState<GodownRow | null>(null);
  const [removing, setRemoving] = useState<GodownRow | null>(null);
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["godowns-overview"] });
    queryClient.invalidateQueries({ queryKey: ["godowns"] });
  };
  const create = useMutation({
    mutationFn: () => api("/godowns", { method: "POST", body: { name: name.trim(), type, address: address.trim() || undefined } }),
    onSuccess: () => { setName(""); setType("GODOWN"); setAddress(""); refresh(); },
  });
  const toggle = useMutation({
    mutationFn: (godown: GodownRow) => api(`/godowns/${godown.id}`, { method: "PATCH", body: { isActive: !godown.isActive } }),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (godown: GodownRow) => api(`/godowns/${godown.id}`, { method: "DELETE" }),
    onSuccess: refresh,
    onSettled: () => setRemoving(null),
  });
  function submit(event: FormEvent) { event.preventDefault(); create.mutate(); }

  return <div className="max-w-4xl space-y-6">
    <PageHeader title={tr("Stock locations")} subtitle="Manage showrooms and godowns where stock is held."/>
    <Card><h2 className="mb-3 font-semibold text-gray-900">{tr("Add a location")}</h2>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-3">
        <Field label="Name"><input required value={name} onChange={(event) => setName(event.target.value)} placeholder="For example: Main Godown" className={inputClass}/></Field>
        <Field label="Location type"><select value={type} onChange={(event) => setType(event.target.value as Godown["type"])} className={inputClass}><option value="GODOWN">{tr("Godown")}</option><option value="SHOWROOM">{tr("Showroom")}</option></select></Field>
        <Field label="Address or note (optional)"><input value={address} onChange={(event) => setAddress(event.target.value)} className={inputClass}/></Field>
        <div className="flex items-end"><button type="submit" disabled={create.isPending} className={primaryBtn}>{create.isPending ? tr("Adding...") : tr("Add godown")}</button></div>
      </form>
      <ErrorText error={create.error}/>
    </Card>
    <Card>
      {isLoading && <Loading/>}
      <ErrorText error={error ?? toggle.error ?? remove.error}/>
      {data && data.length === 0 ? <EmptyState title={tr("No godowns yet")} hint="Add your first one above, for example Main Godown."/> : (
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-gray-500"><tr><th>{tr("Location")}</th><th>{tr("Type")}</th><th className="text-right">{tr("Units")}</th><th className="text-right">Variants stocked</th><th className="pl-6">{tr("Status")}</th><th>{tr("Actions")}</th></tr></thead><tbody>
          {data?.map((godown) => <tr key={godown.id} className="border-t border-gray-100">
            <td className="py-3 pr-4"><p className={`font-medium ${godown.isActive ? "text-gray-900" : "text-gray-400"}`}>{godown.name}</p>{godown.address && <p className="text-xs text-gray-500">{godown.address}</p>}</td>
            <td className="py-3">{godown.type === "SHOWROOM" ? tr("Showroom") : tr("Godown")}</td>
            <td className="py-3 text-right">{godown.units.toLocaleString("en-IN")}</td><td className="py-3 text-right">{godown.variantCount}</td>
            <td className="py-3 pl-6">{godown.isActive ? <Badge tone="green">{tr("Active")}</Badge> : <Badge>{tr("Inactive")}</Badge>}</td>
            <td className="py-3"><div className="flex flex-wrap gap-x-4 gap-y-1"><button onClick={() => setEditing(godown)} className="text-green-700 hover:underline">{tr("Edit")}</button><button onClick={() => toggle.mutate(godown)} className={godown.isActive ? "text-red-600 hover:underline" : "text-green-700 hover:underline"}>{godown.isActive ? tr("Deactivate") : tr("Reactivate")}</button><button onClick={() => setRemoving(godown)} className="text-red-600 hover:underline">{tr("Delete")}</button></div></td>
          </tr>)}
        </tbody></table></div>
      )}
    </Card>
    {editing && <EditDialog key={editing.id} godown={editing} onClose={() => setEditing(null)}/>}
    <ConfirmDialog open={removing !== null} title={`Delete ${removing?.name ?? "godown"}?`} message="This only works for a godown that has never held stock. Otherwise, deactivate it." confirmLabel="Delete" danger onConfirm={() => { if (removing) remove.mutate(removing); }} onCancel={() => setRemoving(null)}/>
  </div>;
}
