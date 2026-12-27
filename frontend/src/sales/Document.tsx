import { useEffect, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { PdfActions } from "./PdfActions";
import { Printer } from "lucide-react";
import { api } from "../api";
import { useText } from "../language";
import { useAuth } from "../auth";
import {
  Card,
  ErrorText,
  Field,
  inputClass,
  Loading,
  PageHeader,
  primaryBtn,
  secondaryBtn,
} from "../components/ui";
import { PaymentInput, SaleOption, Select, Text, grid } from "./controls";
import {
  changes,
  newKey,
  blankPayment,
  inr,
  preferred,
  remember,
  displayDate,
  type Detail,
  type Kind,
} from "./model";

function PrintPanel({ doc }: { doc: Detail }) {
  const tr = useText();
  const [params, setParams] = useSearchParams();
  const type = doc.snapshot.form.buyer.type;
  const [format, select] = useState(params.get("print") || (doc.kind === "BILL" ? preferred(type) : "A4"));
  const [open, toggle] = useState(params.has("print"));
  const pdf = "/api/sales/documents/" + doc.id + "/pdf?format=" + format;
  const file = doc.number.replaceAll("/", "-") + ".pdf";
  const frame = useRef<HTMLIFrameElement>(null);
  const [auto, print] = useState(params.has("print"));

  function runPrint() {
    try {
      frame.current?.contentWindow?.focus();
      frame.current?.contentWindow?.print();
    } catch {
      window.open(pdf, "_blank", "noopener");
    }
  }
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <PdfActions pdf={pdf} file={file} whatsapp />
        <button
          className={secondaryBtn}
          onClick={() => {
            if (open) runPrint();
            else {
              toggle(true);
              print(true);
            }
          }}
        >
          <Printer size={18} />
          {tr("Print")}
        </button>
      </div>
      <details>
        <summary className="min-h-10 py-2">
          {tr("Print format")} · {format === "A4" ? "A4" : format + " mm"}
        </summary>
        <div className="flex flex-wrap items-center gap-2">
          {["58", "80", "A4"].map((size) => (
            <button
              key={size}
              aria-pressed={format === size}
              className={size === format ? primaryBtn : secondaryBtn}
              onClick={() => {
                select(size);
                remember(type, size);
                toggle(true);
              }}
            >
              {size === "A4" ? "A4" : size + " mm"}
            </button>
          ))}
          <a href={pdf} target="_blank" rel="noreferrer" className={secondaryBtn}>
            {tr("Preview")}
          </a>
        </div>
      </details>
      {open && (
        <>
          <iframe
            ref={frame}
            key={pdf}
            src={pdf}
            title={tr("Preview")}
            className="h-[53vh] w-full rounded-lg"
            onLoad={() => {
              if (auto) {
                print(false);
                setParams({}, { replace: true });
                runPrint();
              }
            }}
          />
          <button className={secondaryBtn} onClick={() => toggle(false)}>
            {tr("Close preview")}
          </button>
        </>
      )}
    </Card>
  );
}
export default function Document({ id }: { id: number }) {
  const q = useQuery({
    queryKey: ["sales", "doc", id],
    queryFn: () => api<Detail>("/sales/documents/" + id),
  });
  return q.data ? <View key={q.data.id} d={q.data} /> : q.error ? <ErrorText error={q.error} /> : <Loading />;
}
function View({ d }: { d: Detail }) {
  const tr = useText(),
    { user, can } = useAuth(),
    admin = user?.role === "Admin",
    client = useQueryClient();
  const [p, setPay] = useState({ ...blankPayment(), amount: d.balance });
  const [reason, setReason] = useState(""),
    [sum, money] = useState(""),
    [method, choose] = useState("Cash");
  const [lineId, pick] = useState(d.lines[0]?.id ?? 0),
    [usable, changeQty] = useState("1"),
    [damage, changeDamaged] = useState("0");
  const [quantities, enter] = useState<Record<string, string>>({});
  const [message, notice] = useState("");
  const pending = useRef<{ raw: string; key: string } | null>(null);
  const action = useMutation({
    mutationFn: (body: object) => {
      const raw = JSON.stringify(body);
      if (pending.current?.raw !== raw) pending.current = { raw, key: newKey() };
      return api<Detail>("/sales/documents/" + d.id + "/actions", {
        method: "POST",
        body,
        requestId: pending.current.key,
      });
    },
    onSuccess: (doc) => {
      pending.current = null;
      client.setQueryData(["sales", "doc", d.id], doc);
      changes(client);
      setReason("");
      money("");
      enter({});
      setPay({ ...blankPayment(), amount: doc.balance });
      notice(tr("Saved"));
    },
  });
  function run(operation: string, more: object = {}) {
    if (!action.isPending && window.confirm(tr(operation.replaceAll("_", " ")) + " · " + d.number + "?")) {
      notice("");
      action.mutate({ action: operation, ...more });
    }
  }
  const { form, totals, location, employee } = d.snapshot;
  const bill = d.kind === "BILL",
    quote = d.kind === "QUOTE",
    issued = d.status === "ISSUED",
    active = ["SENT", "ACCEPTED", "PENDING"].includes(d.status);
  const item = (id: number) => totals.lines.find((l) => l.variantId === id)!;
  const nav = useNavigate();
  function clone(kind: Kind, link: boolean) {
    nav(
      "/sales/" +
        (kind === "QUOTE" ? "quote" : kind === "ORDER" ? "order" : "new") +
        "?" +
        (link ? "source" : "copy") +
        "=" +
        d.id,
    );
  }
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [d.id]);
  return (
    <fieldset className="min-w-0 space-y-4" disabled={action.isPending}>
      <PageHeader title={d.number} subtitle={[displayDate(d.issuedAt), employee, location].join(" · ")}>
        <Link className={primaryBtn} to="/sales/new">
          + {tr("New bill")}
        </Link>
      </PageHeader>
      <Card>
        <div className="flex flex-wrap justify-between gap-3">
          <div>
            <b className="text-lg">{form.buyer.name || tr("Walk-in")}</b>
            <p>
              {form.buyer.phone} {form.buyer.business}
            </p>
            <p>
              {tr(d.status)} · {tr(d.delivery.replaceAll("_", " "))}
            </p>
            {d.successor && (
              <Link className="underline" to={"/sales/view/" + d.successor.id}>
                {d.successor.number}
              </Link>
            )}
          </div>
          <div>
            <b className="text-xl">{inr(d.total)}</b>
            {bill && (
              <p>
                {tr("Paid")} {inr(d.paid)} · {tr("Due")} {inr(d.balance)}
              </p>
            )}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {!bill && active && (
            <button className={primaryBtn} onClick={() => clone("BILL", true)}>
              {tr("Convert to bill")}
            </button>
          )}
          <details className="w-full">
            <summary className="min-h-10 py-2">{tr("More actions")}</summary>
            <div className="flex flex-wrap gap-2">
              {quote && active && (
                <>
                  <button className={secondaryBtn} onClick={() => clone("ORDER", true)}>
                    {tr("Convert to order")}
                  </button>
                  {d.status === "SENT" && (
                    <>
                      <button className={secondaryBtn} onClick={() => run("ACCEPT")}>
                        {tr("Accept")}
                      </button>
                      <button className={secondaryBtn} onClick={() => run("REJECT")}>
                        {tr("Reject")}
                      </button>
                    </>
                  )}
                </>
              )}
              {quote && ["SENT", "EXPIRED", "ACCEPTED"].includes(d.status) && (
                <button className={secondaryBtn} onClick={() => clone("QUOTE", true)}>
                  {tr("Revise quotation")}
                </button>
              )}
              <button className={secondaryBtn} onClick={() => clone(d.kind, false)}>
                {tr("Duplicate")}
              </button>
            </div>
          </details>
          {d.customerId && (
            <Link className={secondaryBtn} to={"/sales/customers/" + d.customerId}>
              {tr("Customer ledger")}
            </Link>
          )}
        </div>
      </Card>
      <PrintPanel doc={d} />
      {issued && Number(d.balance) > 0 && (
        <Card>
          <h2 className="mb-2 font-semibold">{tr("Record payment")}</h2>
          <PaymentInput part={p} set={setPay} details />
          <button className={primaryBtn + " mt-2"} onClick={() => run("PAYMENT", { payment: p })}>
            {tr("Record payment")}
          </button>
        </Card>
      )}
      <Card>
        <h2 className="font-semibold">{tr("Items")}</h2>
        {d.lines.map((l) => (
          <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 border-b py-3">
            <div className="min-w-0 break-words">
              <b>{item(l.variantId).name}</b>
              <SaleOption item={item(l.variantId)} />
              <p>
                {l.quantity} × {inr(item(l.variantId).rate)} · {tr("Discount")}{" "}
                {inr(item(l.variantId).reduction)}
              </p>
              {admin && l.untracked > 0 && (
                <p className="text-amber-800">
                  {tr("Unrecorded at sale")} {l.untracked}
                </p>
              )}
              {d.kind === "ORDER" && active && (
                <p>
                  {tr("Reserved")} {l.reserved} · {tr("To source")} {l.quantity - l.reserved}
                </p>
              )}
              {l.returns.map((r) => (
                <span key={r.id}>
                  {tr("Return")} #{r.id} {tr(r.status)}
                </span>
              ))}
            </div>
            <b>{inr(item(l.variantId).amount)}</b>
          </div>
        ))}
        <p className="mt-3 text-sm">
          {[
            form.deliveryType,
            form.recipient,
            form.contact,
            form.address,
            form.expected,
            form.driver,
            form.driverPhone,
            form.vehicle,
            form.instructions,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </Card>
      {issued &&
        form.deferred &&
        d.delivery !== "DELIVERED" &&
        ["DISPATCH", "DELIVER"].map((stage) => {
          const rows = d.lines
            .map((l) => ({
              id: l.id,
              qty: stage === "DISPATCH" ? l.quantity - l.dispatched : l.dispatched - l.delivered,
              name: item(l.variantId).name + " " + item(l.variantId).option,
            }))
            .filter((l) => l.qty > 0);
          return (
            !!rows.length && (
              <Card key={stage}>
                <b>{tr(stage)}</b>
                <div className={grid}>
                  {rows.map((l) => (
                    <Text
                      key={l.id}
                      label={l.name + " / " + l.qty}
                      type="number"
                      value={quantities[stage + l.id] ?? "0"}
                      set={(value) => enter({ ...quantities, [stage + l.id]: value })}
                    />
                  ))}
                </div>
                <button
                  className={primaryBtn + " mt-2"}
                  onClick={() =>
                    run(stage, {
                      lines: rows
                        .map((r) => ({ lineId: r.id, quantity: Number(quantities[stage + r.id]) }))
                        .filter((r) => r.quantity > 0),
                    })
                  }
                >
                  {tr(stage)}
                </button>
              </Card>
            )
          );
        })}
      {(bill || (active && !quote)) && (
        <Card>
          <details>
            <summary className="cursor-pointer py-2 font-semibold">
              {tr("Return or cancel")}
              {admin ? " · " + tr("Financial corrections") : ""}
            </summary>
            <Text label="Reason" value={reason} set={setReason} />
            {issued || (d.kind === "ORDER" && active) ? (
              <button
                className={secondaryBtn + " mt-3 text-red-700"}
                onClick={() => run(admin ? "CANCEL" : "REQUEST_CANCEL", { reason })}
              >
                {tr(admin ? "Cancel document" : "Request cancellation")}
              </button>
            ) : null}
            {bill &&
              can("returns.record") &&
              d.lines.some((l) => l.dispatched > 0 && l.quantity > l.untracked) && (
                <div className="my-4 space-y-2">
                  <Field label="Product">
                    <select
                      className={inputClass}
                      value={lineId}
                      onChange={(e) => pick(Number(e.target.value))}
                    >
                      {d.lines.map((l) => (
                        <option key={l.id} value={l.id}>
                          {item(l.variantId).name} · {item(l.variantId).option}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <div className={grid}>
                    <Text label="Usable" type="number" set={changeQty} value={usable} />
                    <Text label="Damaged" type="number" set={changeDamaged} value={damage} />
                  </div>
                  <button
                    className={secondaryBtn}
                    onClick={() =>
                      run("RETURN", { lineId, reason, usable: Number(usable), damaged: Number(damage) })
                    }
                  >
                    {tr("Request return approval")}
                  </button>
                </div>
              )}
            {bill && admin && (
              <div className="mt-3 space-y-2">
                <p>
                  {tr("Credit notes")} {inr(d.credit)} · {tr("Refunds")} {inr(d.refunded)}
                </p>
                <Text label="Amount" type="money" value={sum} set={money} />
                <Select
                  label="Refund method"
                  value={method}
                  options={["Cash", "UPI", "Bank transfer", "Card"]}
                  set={choose}
                />
                {issued && (
                  <button className={secondaryBtn} onClick={() => run("CREDIT", { amount: sum, reason })}>
                    {tr("Issue credit note")}
                  </button>
                )}{" "}
                <button
                  className={secondaryBtn}
                  onClick={() => run("REFUND", { amount: sum, method, reason })}
                >
                  {tr("Approve refund")}
                </button>
              </div>
            )}
          </details>
        </Card>
      )}
      <ErrorText error={action.error} />
      {message && <p role="status">{message}</p>}
      <Card>
        <details>
          <summary className="min-h-10 py-2 font-semibold">
            {tr("History")} ({d.events.length})
          </summary>
          {d.events.map((e) => (
            <p key={e.id} className="border-b py-2 text-sm">
              {displayDate(e.createdAt)} · {e.details.actor?.name || e.user.name}{" "}
              {admin && (
                <>
                  #{e.user.id} {e.details.actor?.role && tr(e.details.actor.role)}
                </>
              )}{" "}
              · {tr(e.action === "ISSUE" ? d.kind : e.action)} {e.method} {e.amount && inr(e.amount)}{" "}
              {e.details.reason} {admin && e.details.manualReason}{" "}
              {e.action === "PAYMENT" && d.customerId && (
                <a
                  className="underline"
                  download={"receipt-" + e.id + ".pdf"}
                  href={"/api/sales/customers/" + d.customerId + "/payments/" + e.id + "/pdf"}
                >
                  {tr("Receipt PDF")}
                </a>
              )}
            </p>
          ))}
        </details>
      </Card>
    </fieldset>
  );
}
