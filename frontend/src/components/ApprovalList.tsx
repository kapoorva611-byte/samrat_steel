import { useText } from "../language";
import { useState, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { ErrorText, primaryBtn } from "./ui";

// Each decision uses its existing endpoint and transaction. Stop on the first
// failure so the user can fix it and retry only the remaining records.
export default function ApprovalList<T extends { id: number }>({
  items, eligible, approve, describe, refresh, busy, children,
}: {
  items: T[];
  eligible: (item: T) => boolean;
  approve: (item: T) => Promise<unknown>;
  describe: (item: T) => string;
  refresh: () => void;
  busy: boolean;
  children: (item: T, saving: boolean) => ReactNode;
}) {
  const tr = useText();
  const [ids, setIds] = useState<number[]>([]);
  const [done, setDone] = useState(0);
  const available = items.filter(eligible);
  const selected = available.filter((item) => ids.includes(item.id));
  const batch = useMutation({
    mutationFn: async (rows: T[]) => {
      setDone(0);
      for (const item of rows) {
        await approve(item);
        setDone((n) => n + 1);
      }
    },
    onSettled: () => { setIds([]); refresh(); },
  });
  const saving = busy || batch.isPending;
  return (
    <div className="space-y-3">
      {available.length > 0 && <div className="flex flex-wrap items-center gap-4">
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" disabled={saving} className="size-5"
            checked={selected.length === available.length}
            onChange={(e) => setIds(e.target.checked ? available.map((row) => row.id) : [])} />
          {tr("Select all eligible")} ({available.length})
        </label>
        <button className={primaryBtn} disabled={saving || !selected.length} onClick={() => {
          const preview = selected.slice(0, 8).map(describe).join("\n");
          const extra = selected.length > 8 ? "\nAnd " + (selected.length - 8) + " more" : "";
          if (window.confirm(`${tr("Approve these records and update stock?")} (${selected.length})\n\n${preview}${extra}`))
            batch.mutate(selected);
        }}>{tr("Approve selected")} ({selected.length})</button>
      </div>}
      {(batch.isPending || batch.isSuccess || batch.isError) && <p role="status" className="text-sm">
        {done} {tr("approved")}{batch.isPending ? " · " + tr("Saving…") : batch.isError ? " · " + tr("Stopped. Review remaining items.") : ""}
      </p>}
      <ErrorText error={batch.error} />
      {items.map((item) => (
        <fieldset key={item.id} disabled={batch.isPending} className="min-w-0">
          {eligible(item) && <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" className="size-5" disabled={saving} aria-label={"Select " + describe(item)}
              checked={ids.includes(item.id)} onChange={(e) => setIds(e.target.checked ? [...ids, item.id] : ids.filter((id) => id !== item.id))} />
            {describe(item)}
          </label>}
          {children(item, saving)}
        </fieldset>
      ))}
    </div>
  );
}
