import { useState } from "react";
import { useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../auth";
import { api } from "../api";
import { Card, PageHeader, ErrorText, Loading, primaryBtn, secondaryBtn } from "../components/ui";
import { useText } from "../language";
import {
  blankPayment,
  changes,
  day,
  displayDate,
  inr,
  newKey,
  paise,
  type Customer,
  type Sale,
} from "./model";
import { PaymentInput, Check, Text, grid } from "./controls";
import { PdfActions } from "./PdfActions";
import { Row } from "./History";

type Entry = {
  id: number;
  reversed: boolean;
  date: string;
  paymentDate?: string;
  number: string;
  action: string;
  employee: string;
  employeeId: number;
  method: string;
  reference?: string;
  notes?: string;
  billed: string;
  received: string;
  balance: string;
  allocations?: { number: string; amount: string }[];
};
type Ledger = {
  customer: Customer;
  advance: string;
  due: string;
  balance: string;
  documents: Sale[];
  entries: Entry[];
  open: { id: number; number: string; balance: string; dueDate?: string }[];
};

export function Statement() {
  const { id } = useParams(),
    tr = useText(),
    client = useQueryClient(),
    admin = useAuth().user?.role === "Admin";
  const path = "/sales/customers/" + id;
  const q = useQuery({ queryKey: ["sales", "customer", id], queryFn: () => api<Ledger>(path) });
  const [part, set] = useState(blankPayment),
    [date, setDate] = useState(() => day()),
    [notes, write] = useState(""),
    [ids, select] = useState<number[]>([]);
  const [mode, edit] = useState(""),
    [receipt, show] = useState(0),
    [key, rekey] = useState(newKey);
  function start(next: string) {
    edit(next);
    set(blankPayment());
    write("");
    select([]);
    setDate(next === "OPENING" ? "" : day());
    rekey(newKey());
    show(0);
  }
  const save = useMutation({
    mutationFn: ({ body, requestId }: { body: { action: string }; requestId: string }) =>
      api<{ eventId: number }>(path + "/entries", { method: "POST", requestId, body }),
    onSuccess: ({ eventId }, { body }) => {
      changes(client);
      start("");
      if (body.action === "PAYMENT") show(eventId);
    },
  });
  if (!q.data) return q.error ? <ErrorText error={q.error} /> : <Loading />;
  const { customer: c, due, advance, entries, documents, open } = q.data;
  const opening = mode === "OPENING";
  const extra = Math.max(0, paise(part.amount) - paise(due));
  function submit() {
    if (
      !window.confirm(
        [
          c.name,
          tr(opening ? "Opening balance" : "Record payment"),
          inr(part.amount),
          !opening && part.method,
        ]
          .filter(Boolean)
          .join(" · "),
      )
    )
      return;
    const body = opening
      ? { action: mode, amount: part.amount, notes, dueDate: date }
      : { action: mode, payment: { ...part, paymentDate: date, notes }, invoiceIds: ids };
    save.mutate({ body, requestId: key });
  }
  function reverse(e: Entry) {
    const reason = window.prompt(
      tr("Reason for correction") +
        " · " +
        e.number +
        " · " +
        inr(e.action === "PAYMENT" ? e.received : e.billed),
    );
    if (!reason?.trim()) return;
    const body = { action: "REVERSE", eventId: e.id, reason };
    save.mutate({ body, requestId: newKey() });
  }
  const file = (eventId: number) => "/api" + path + "/payments/" + eventId + "/pdf";
  return (
    <div className="space-y-3 break-words">
      <PageHeader
        title={c.name}
        subtitle={[c.godown.name, c.phone, c.business, c.address].filter(Boolean).join(" · ")}
      />
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p>{tr("Outstanding")}</p>
            <b className="text-3xl">{inr(due)}</b>
          </div>
          {Number(advance) > 0 && (
            <div>
              <p>{tr("Advance")}</p>
              <b>{inr(advance)}</b>
            </div>
          )}
          {!mode && (
            <button
              className={primaryBtn}
              disabled={save.isPending}
              onClick={() => {
                save.reset();
                start("PAYMENT");
              }}
            >
              {tr("Record payment")}
            </button>
          )}
        </div>
        {Math.round(Number(q.data.balance) * 100) !== paise(due) - paise(advance) && (
          <p>
            {tr("Net balance")} {inr(q.data.balance)}
          </p>
        )}
        {!mode && (
          <div className="flex flex-wrap gap-2">
            <PdfActions
              pdf={"/api" + path + "/pdf"}
              file={"statement-" + id + ".pdf"}
              label="Download statement"
              whatsapp
            />
            {admin && !entries.some((e) => e.action === "OPENING" && !e.reversed) && (
              <button
                className={secondaryBtn}
                onClick={() => {
                  save.reset();
                  start("OPENING");
                }}
              >
                {tr("Opening balance")}
              </button>
            )}
          </div>
        )}
        {mode && (
          <fieldset disabled={save.isPending} className="min-w-0 space-y-3 border-t pt-3">
            {opening ? (
              <Text
                label="Opening balance"
                type="money"
                value={part.amount}
                set={(amount) => set({ ...part, amount })}
              />
            ) : (
              <PaymentInput part={part} set={set} />
            )}
            <div className={grid}>
              <Text
                label={opening ? "Due date (optional)" : "Payment date"}
                value={date}
                type="date"
                set={setDate}
              />
              <Text label="Notes" value={notes} set={write} />
            </div>
            {!opening && open.length > 1 && (
              <details>
                <summary>
                  {tr(ids.length ? "Selected bills first" : "Oldest dues first")} · {tr("Choose bills")}
                </summary>
                {open.map((b) => (
                  <Check
                    key={b.id}
                    value={ids.includes(b.id)}
                    set={(checked) => select(checked ? [...ids, b.id] : ids.filter((i) => i !== b.id))}
                  >
                    {b.number} · {inr(b.balance)} {b.dueDate}
                  </Check>
                ))}
                <p>{tr("Any remainder goes to the oldest unpaid bills.")}</p>
              </details>
            )}
            {!opening && extra > 0 && (
              <p>
                {tr("Advance")} · {inr(extra / 100)}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                className={primaryBtn}
                disabled={
                  !paise(part.amount) ||
                  (!opening && (!date || date > day() || (part.method !== "Cash" && !part.confirmed)))
                }
                onClick={submit}
              >
                {tr(opening ? "Save opening balance" : "Save payment")}
              </button>
              <button
                className={secondaryBtn}
                onClick={() => {
                  save.reset();
                  start("");
                }}
              >
                {tr("Cancel")}
              </button>
            </div>
          </fieldset>
        )}
        <ErrorText error={save.error || q.error} />
        {save.isSuccess && (
          <div
            className="flex flex-wrap items-center gap-2 rounded-lg bg-green-50 p-3 text-green-900"
            role="status"
          >
            <b>{tr("Saved")}</b>
            {receipt > 0 && (
              <PdfActions
                pdf={file(receipt)}
                file={"receipt-" + receipt + ".pdf"}
                label="Receipt PDF"
                whatsapp
              />
            )}
          </div>
        )}
      </Card>
      <Card>
        <h2 className="font-semibold">{tr("Customer ledger")}</h2>
        {entries
          .slice()
          .reverse()
          .map((e) => (
            <div
              key={e.id}
              className="flex flex-wrap items-center justify-between gap-2 border-b py-3 text-sm"
            >
              <div>
                <b>
                  {tr(e.action)} · {inr(Number(e.billed) || e.received)} {e.method}{" "}
                  {e.reversed && tr("Reversed")}
                </b>
                <p>
                  {e.paymentDate || displayDate(e.date)} · {e.number} · {e.employee}{" "}
                  {admin && "#" + e.employeeId}
                </p>
                <p>{[e.reference, e.notes].filter(Boolean).join(" · ")}</p>
                {e.allocations?.map((a) => (
                  <p key={a.number}>
                    {a.number} · {inr(a.amount)}
                  </p>
                ))}
              </div>
              <b>
                {tr("Balance")} {inr(e.balance)}
              </b>
              {e.action === "PAYMENT" && (
                <a className={secondaryBtn} download={"receipt-" + e.id + ".pdf"} href={file(e.id)}>
                  {tr("Receipt PDF")}
                </a>
              )}
              {admin && !mode && !e.reversed && ["PAYMENT", "OPENING"].includes(e.action) && (
                <button
                  className="min-h-11 text-red-700 underline"
                  disabled={save.isPending}
                  onClick={() => reverse(e)}
                >
                  {tr("Reverse entry")}
                </button>
              )}
            </div>
          ))}
      </Card>
      {documents.map((d) => (
        <Row key={d.id} d={d} />
      ))}
    </div>
  );
}
