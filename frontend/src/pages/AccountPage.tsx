import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { api } from "../api";
import { Card, ErrorText, Field, PageHeader, inputClass, primaryBtn } from "../components/ui";

export default function AccountPage() {
  const [current, setCurrent] = useState(""); const [next, setNext] = useState(""); const [again, setAgain] = useState("");
  const mutation = useMutation({ mutationFn: () => api("/auth/change-password", { method: "POST", body: { currentPassword: current, newPassword: next } }), onSuccess: () => { setCurrent(""); setNext(""); setAgain(""); } });
  const mismatch = again !== "" && next !== again;
  function submit(e: FormEvent) { e.preventDefault(); if (!mismatch) mutation.mutate(); }
  return <div className="max-w-md"><PageHeader title="Change password"/><Card><form onSubmit={submit} className="space-y-4"><Field label="Current password"><input required type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} className={inputClass}/></Field><Field label="New password (10+ characters)"><input required minLength={10} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} className={inputClass}/></Field><Field label="New password again"><input required type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} className={inputClass}/></Field>{mismatch && <p className="text-sm text-red-600">The two new passwords don't match.</p>}<ErrorText error={mutation.error}/>{mutation.isSuccess && <p className="text-sm text-green-700">Password changed.</p>}<button type="submit" disabled={mutation.isPending || mismatch} className={primaryBtn}>{mutation.isPending ? "Saving..." : "Change password"}</button></form></Card></div>;
}
