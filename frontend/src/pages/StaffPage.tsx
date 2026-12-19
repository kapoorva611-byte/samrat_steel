import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useAuth } from "../auth";
import { formatDate } from "../format";
import type { Role, StaffUser } from "../types";
import { Card, ErrorText, Field, Loading, PageHeader, inputClass, primaryBtn } from "../components/ui";

export default function StaffPage() {
  const { user: me } = useAuth(); const queryClient = useQueryClient();
  const users = useQuery({ queryKey: ["users"], queryFn: () => api<StaffUser[]>("/users") });
  const roles = useQuery({ queryKey: ["roles"], queryFn: () => api<Role[]>("/roles") });
  const [name, setName] = useState(""); const [email, setEmail] = useState(""); const [password, setPassword] = useState(""); const [roleId, setRoleId] = useState("");
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["users"] });
  const create = useMutation({ mutationFn: () => api("/users", { method: "POST", body: { name: name.trim(), email: email.trim(), password, roleId: Number(roleId) } }), onSuccess: () => { setName(""); setEmail(""); setPassword(""); refresh(); } });
  const update = useMutation({ mutationFn: (input: { id: number; body: { isActive?: boolean; roleId?: number } }) => api(`/users/${input.id}`, { method: "PATCH", body: input.body }), onSuccess: refresh });
  function submit(e: FormEvent) { e.preventDefault(); create.mutate(); }
  return <div className="max-w-4xl space-y-6"><PageHeader title="Staff accounts"/><Card><h2 className="mb-3 font-semibold text-green-900">Add a staff member</h2><form onSubmit={submit} className="grid gap-4 sm:grid-cols-2"><Field label="Name"><input required value={name} onChange={(e) => setName(e.target.value)} className={inputClass}/></Field><Field label="Email (their login name)"><input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass}/></Field><Field label="Temporary password (10+ characters)"><input required minLength={10} type="text" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass}/></Field><Field label="Role"><select required value={roleId} onChange={(e) => setRoleId(e.target.value)} className={inputClass}><option value="">Choose a role</option>{roles.data?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field><div className="sm:col-span-2"><button type="submit" disabled={create.isPending} className={primaryBtn}>{create.isPending ? "Creating..." : "Create account"}</button><p className="mt-2 text-sm text-gray-500">Tell them to change this password after their first login.</p><ErrorText error={create.error}/></div></form></Card>
    <Card><h2 className="mb-3 font-semibold text-green-900">Everyone</h2>{users.isLoading && <Loading/>}<ErrorText error={users.error ?? update.error}/><div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-gray-500"><tr><th className="pb-2">Name</th><th className="pb-2">Email</th><th className="pb-2">Role</th><th className="pb-2">Created</th><th className="pb-2">Status</th></tr></thead><tbody>{users.data?.map((u) => { const isMe = u.id === me?.id; return <tr key={u.id} className="border-t"><td className="py-2 font-medium">{u.name}{isMe && " (you)"}</td><td className="py-2">{u.email}</td><td className="py-2"><select disabled={isMe} value={u.role.id} onChange={(e) => update.mutate({ id: u.id, body: { roleId: Number(e.target.value) } })} className="rounded border border-gray-300 px-2 py-1">{roles.data?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></td><td className="py-2">{formatDate(u.createdAt)}</td><td className="py-2">{isMe ? <span className="text-green-700">Active</span> : <button className={u.isActive ? "text-red-600 hover:underline" : "text-green-700 hover:underline"} onClick={() => update.mutate({ id: u.id, body: { isActive: !u.isActive } })}>{u.isActive ? "Deactivate" : "Reactivate"}</button>}</td></tr>; })}</tbody></table></div></Card>
  </div>;
}
