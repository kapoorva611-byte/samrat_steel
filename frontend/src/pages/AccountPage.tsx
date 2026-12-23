import { useText } from "../language";
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useAuth } from "../auth";
import { MIN_PERSONAL_PASSWORD_LENGTH } from "../passwords";
import { Card, ErrorText, Field, PageHeader, inputClass, primaryBtn } from "../components/ui";

export default function AccountPage() {
  const tr = useText();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const forced = user?.mustChangePassword ?? false;
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");

  const mutation = useMutation({
    mutationFn: () => api("/auth/change-password", { method: "POST", body: { currentPassword: current, newPassword: next } }),
    onSuccess: async () => {
      setCurrent(""); setNext(""); setAgain("");
      await queryClient.invalidateQueries({ queryKey: ["me"] });
      if (forced) navigate("/", { replace: true });
    },
  });
  const mismatch = again !== "" && next !== again;
  function submit(e: FormEvent) { e.preventDefault(); if (!mismatch) mutation.mutate(); }

  return <div className="max-w-md"><PageHeader title={forced ? tr("Choose a new password") : tr("Change password")}/>
    {forced && <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">Your current password was set by the owner. Choose your own to continue.</p>}
    <Card><form onSubmit={submit} className="space-y-4">
      <Field label={forced ? tr("Temporary password") : tr("Current password")}><input required type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} className={inputClass}/></Field>
      <Field label={`${tr("New password")} (${MIN_PERSONAL_PASSWORD_LENGTH}+ ${tr("characters")})`}><input required minLength={MIN_PERSONAL_PASSWORD_LENGTH} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} className={inputClass}/></Field>
      <Field label="New password again"><input required type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} className={inputClass}/></Field>
      {mismatch && <p className="text-sm text-red-600">{tr("The two new passwords don't match.")}</p>}
      <ErrorText error={mutation.error}/>
      {mutation.isSuccess && !forced && <p className="text-sm text-green-700">{tr("Password changed.")}</p>}
      <button type="submit" disabled={mutation.isPending || mismatch} className={primaryBtn}>{mutation.isPending ? tr("Saving...") : tr("Save new password")}</button>
    </form></Card>
  </div>;
}
