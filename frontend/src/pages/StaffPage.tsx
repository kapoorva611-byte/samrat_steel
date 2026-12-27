import { useText } from "../language";
import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useAuth } from "../auth";
import { formatDate } from "../format";
import { generatePassword, MIN_TEMPORARY_PASSWORD_LENGTH } from "../passwords";
import type { Role, StaffUser } from "../types";
import { useGodowns } from "../hooks";
import Modal from "../components/Modal";
import { Card, ErrorText, Field, Loading, PageHeader, inputClass, primaryBtn, secondaryBtn } from "../components/ui";

function ResetPasswordDialog({ user, onClose }: { user: StaffUser; onClose: () => void }) {
  const tr = useText();
  const queryClient = useQueryClient();
  const [password, setPassword] = useState(() => generatePassword());
  const [done, setDone] = useState(false);
  const mutation = useMutation({
    mutationFn: () => api(`/users/${user.id}/reset-password`, { method: "POST", body: { password } }),
    onSuccess: () => { setDone(true); queryClient.invalidateQueries({ queryKey: ["users"] }); },
  });
  function submit(e: FormEvent) { e.preventDefault(); mutation.mutate(); }
  return <Modal open onClose={onClose} title={`Reset password for ${user.name}`}>
    {done ? <div>
      <p className="text-sm text-gray-600">Give this temporary password to {user.name} in person or by phone. You will not be able to look it up again.</p>
      <p className="mt-3 select-all rounded-lg bg-gray-100 px-3 py-2 font-mono text-sm">{password}</p>
      <p className="mt-3 text-sm text-gray-600">They will be asked to choose their own password the next time they sign in.</p>
      <div className="mt-6 flex justify-end"><button onClick={onClose} className={primaryBtn}>{tr("Done")}</button></div>
    </div> : <form onSubmit={submit}>
      <p className="mb-3 text-sm text-gray-600">Set a temporary password. Any session {user.name} has open is locked until they choose a new password.</p>
      <Field label={`${tr("Temporary password")} (${MIN_TEMPORARY_PASSWORD_LENGTH}+ ${tr("characters")})`}><input required minLength={MIN_TEMPORARY_PASSWORD_LENGTH} autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass}/></Field>
      <button type="button" onClick={() => setPassword(generatePassword())} className="mt-2 text-sm text-green-700 hover:underline">Generate another</button>
      <ErrorText error={mutation.error}/>
      <div className="mt-6 flex justify-end gap-3"><button type="button" onClick={onClose} className={secondaryBtn}>{tr("Cancel")}</button><button type="submit" disabled={mutation.isPending} className={primaryBtn}>{mutation.isPending ? "Resetting..." : tr("Reset password")}</button></div>
    </form>}
  </Modal>;
}

export default function StaffPage() {
  const tr = useText();
  const { user: me } = useAuth();
  const queryClient = useQueryClient();
  const users = useQuery({ queryKey: ["users"], queryFn: () => api<StaffUser[]>("/users") });
  const roles = useQuery({ queryKey: ["roles"], queryFn: () => api<Role[]>("/roles") });
  const godowns = useGodowns();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [roleId, setRoleId] = useState("");
  const [godownIds, setGodownIds] = useState<number[]>([]);
  const [resetFor, setResetFor] = useState<StaffUser | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["users"] });
  const selectedRole = roles.data?.find((role) => String(role.id) === roleId);
  const create = useMutation({
    mutationFn: () => api("/users", { method: "POST", body: { name: name.trim(), email: email.trim(), password, roleId: Number(roleId), godownIds } }),
    onSuccess: () => { setName(""); setEmail(""); setPassword(""); setGodownIds([]); refresh(); },
  });
  const update = useMutation({
    mutationFn: (input: { id: number; body: { isActive?: boolean; roleId?: number; godownIds?: number[] } }) => api(`/users/${input.id}`, { method: "PATCH", body: input.body }),
    onSuccess: refresh,
  });
  function submit(e: FormEvent) { e.preventDefault(); create.mutate(); }

  return <div className="max-w-4xl space-y-6">
    <PageHeader title={tr("Staff accounts")}/>
    <Card><h2 className="mb-3 font-semibold text-green-900">{tr("Add a staff member")}</h2>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <Field label="Name"><input required value={name} onChange={(e) => setName(e.target.value)} className={inputClass}/></Field>
        <Field label="Email (their login name)"><input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass}/></Field>
        <Field label={`${tr("Temporary password")} (${MIN_TEMPORARY_PASSWORD_LENGTH}+ ${tr("characters")})`}><input required minLength={MIN_TEMPORARY_PASSWORD_LENGTH} type="text" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass}/></Field>
        <Field label="Role"><select required value={roleId} onChange={(e) => { const next = roles.data?.find((role) => role.id === Number(e.target.value)); setRoleId(e.target.value); if (!next || next.permissions.includes("stock.manage") || !["stock.transfer", "stock.request", "returns.record", "sales.use"].some((permission) => next.permissions.includes(permission))) setGodownIds([]); }} className={inputClass}><option value="">{tr("Choose a role")}</option>{roles.data?.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</select></Field>
        {selectedRole?.permissions.includes("sales.use") && <p className="text-sm sm:col-span-2">{tr(selectedRole.name==="Admin"?"Full access at all locations, including refunds and corrections.":"Bills, quotations and payments at assigned locations only.")}</p>}
        {selectedRole && !selectedRole.permissions.includes("stock.manage") && ["stock.transfer", "stock.request", "returns.record", "sales.use"].some((permission) => selectedRole.permissions.includes(permission)) && <Field label="Assigned stock locations"><select multiple value={godownIds.map(String)} onChange={(e) => setGodownIds(Array.from(e.currentTarget.selectedOptions, (option) => Number(option.value)))} className={`${inputClass} min-h-24`}>{godowns.data?.map((godown) => <option key={godown.id} value={godown.id}>{godown.name} ({godown.type === "SHOWROOM" ? tr("Showroom") : tr("Godown")})</option>)}</select><span className="text-xs text-gray-500">Hold Ctrl or Command to choose more than one.</span></Field>}
        <div className="sm:col-span-2"><button type="submit" disabled={create.isPending} className={primaryBtn}>{create.isPending ? tr("Creating...") : tr("Create account")}</button><p className="mt-2 text-sm text-gray-500">They will be asked to choose their own password the first time they sign in.</p><ErrorText error={create.error}/></div>
      </form>
    </Card>
    <Card><h2 className="mb-3 font-semibold text-green-900">{tr("Everyone")}</h2>{users.isLoading && <Loading/>}<ErrorText error={users.error ?? update.error}/>
      <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-gray-500"><tr><th className="pb-2">{tr("Name")}</th><th className="pb-2">{tr("Email")}</th><th className="pb-2">{tr("Role")}</th><th className="pb-2">{tr("Created")}</th><th className="pb-2">{tr("Status")}</th><th className="pb-2">{tr("Password")}</th></tr></thead>
        <tbody>{users.data?.map((u) => { const isMe = u.id === me?.id; return <tr key={u.id} className="border-t">
          <td className="py-2 font-medium">{u.name} #{u.id}{isMe && " (you)"}{u.mustChangePassword && <span className="ml-2 rounded-md bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">Must change password</span>}</td>
          <td className="py-2">{u.email}</td>
          <td className="py-2"><select disabled={isMe} value={u.role.id} onChange={(e) => update.mutate({ id: u.id, body: { roleId: Number(e.target.value) } })} className="rounded border border-gray-300 px-2 py-1">{roles.data?.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</select>{!u.role.permissions.includes("stock.manage") && ["stock.transfer", "stock.request", "returns.record", "sales.use"].some((permission) => u.role.permissions.includes(permission)) && <select multiple disabled={isMe || update.isPending} aria-label={`Assigned stock locations for ${u.name}`} value={u.godownAssignments.map((assignment) => String(assignment.godownId))} onChange={(e) => update.mutate({ id: u.id, body: { godownIds: Array.from(e.currentTarget.selectedOptions, (option) => Number(option.value)) } })} className="mt-2 block min-h-20 rounded border border-gray-300 px-2 py-1">{godowns.data?.map((godown) => <option key={godown.id} value={godown.id}>{godown.name} ({godown.type === "SHOWROOM" ? tr("Showroom") : tr("Godown")})</option>)}</select>}{u.godownAssignments.length > 0 && <p className="mt-1 text-xs text-gray-500">Assigned: {u.godownAssignments.map((assignment) => assignment.godown.name).join(", ")}</p>}</td>
          <td className="py-2">{formatDate(u.createdAt)}</td>
          <td className="py-2">{isMe ? <span className="text-green-700">{tr("Active")}</span> : <button className={u.isActive ? "text-red-600 hover:underline" : "text-green-700 hover:underline"} onClick={() => update.mutate({ id: u.id, body: { isActive: !u.isActive } })}>{u.isActive ? tr("Deactivate") : tr("Reactivate")}</button>}</td>
          <td className="py-2">{!isMe && <button onClick={() => setResetFor(u)} className="text-green-700 hover:underline">{tr("Reset password")}</button>}</td>
        </tr>; })}</tbody></table></div>
    </Card>
    {resetFor && <ResetPasswordDialog key={resetFor.id} user={resetFor} onClose={() => setResetFor(null)}/>}
  </div>;
}
