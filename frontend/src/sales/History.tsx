import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useAuth } from "../auth";
import { useDebounced, useGodowns } from "../hooks";
import { useText } from "../language";
import {
  Card,
  PageHeader,
  ErrorText,
  Field,
  Loading,
  inputClass,
  primaryBtn,
  secondaryBtn,
} from "../components/ui";
import { api } from "../api";
import { BuyerFields, Check, Select, Text, grid } from "./controls";
import {
  blankBuyer,
  changes,
  day,
  displayDate,
  inr,
  newKey,
  type Customer,
  type Sale,
  type Item,
  type Settings,
} from "./model";

function Pages({ page, move, more }: { page: number; move: (p: number) => void; more: boolean }) {
  const tr = useText();
  return page > 1 || more ? (
    <div className="flex items-center gap-3 py-4">
      <button className={secondaryBtn} disabled={page <= 1} onClick={() => move(page - 1)}>
        {tr("Previous")}
      </button>
      {page}
      <button className={secondaryBtn} disabled={!more} onClick={() => move(page + 1)}>
        {tr("Next")}
      </button>
    </div>
  ) : null;
}
export function Row({ d }: { d: Sale }) {
  const tr = useText();
  return (
    <Link
      to={"/sales/view/" + d.id}
      className="block rounded-xl border border-gray-200 bg-white p-4 hover:border-green-700"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <b className="text-green-800">
            {d.number} · {d.customer?.name || d.buyer || tr("Walk-in")}
          </b>
          <p className="text-sm">
            {displayDate(d.issuedAt)} · {d.godown.name} · {d.creator.name}
          </p>
          <p className="text-sm">
            {tr(d.status)} · {tr(d.delivery.replaceAll("_", " "))}
          </p>
          {d.status === "ISSUED" &&
            d.events?.length > 0 &&
            d.events.some((e) => !e.action || e.action === "REQUEST_CANCEL") && (
              <b className="text-amber-800">{tr("Cancellation requested")}</b>
            )}
        </div>
        <div>
          <b>{inr(d.total)}</b>
          {d.kind === "BILL" && d.status === "ISSUED" && (
            <p className="text-sm">
              {tr(!Number(d.balance) ? "Paid" : Number(d.paid) ? "Partially paid" : "Unpaid")} · {inr(d.paid)}{" "}
              · {tr("Due")} {inr(d.balance)}
            </p>
          )}
        </div>
      </div>
    </Link>
  );
}
type Summary = {
  groups: {
    employeeId: number;
    godownId: number;
    employee: string;
    location: string;
    bills: number;
    sales: string;
    collected: string;
    refunds: string;
  }[];
  staff: { name: string; id: number }[];
  outstanding: string;
  deliveries: number;
  quotations: number;
};
function useSummary(date: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["sales", "summary", date],
    queryFn: () => api<Summary>("/sales/daily?day=" + date),
    enabled: user?.role === "Admin" && !!date,
  });
}
export function History({ view }: { view: string }) {
  const tr = useText(),
    places = useGodowns(),
    summary = useSummary(day());
  const [page, move] = useState(1),
    [text, type] = useState(""),
    [filters, setFilters] = useState<Record<string, string>>({});
  const quote = view === "quotes",
    order = view === "orders";
  const q = useDebounced(text);
  const query = new URLSearchParams({
    kind: quote ? "QUOTE" : order ? "ORDER" : "BILL",
    page: String(page),
    q,
  });
  for (const [k, v] of Object.entries(filters)) if (v) query.set(k, v);
  function set(patch: Record<string, string>) {
    setFilters({ ...filters, ...patch });
    move(1);
  }
  const list = useQuery({
    queryKey: ["sales", "history", query.toString()],
    queryFn: () => api<{ count: number; rows: Sale[] }>("/sales/documents?" + query),
  });
  return (
    <div className="space-y-3">
      <PageHeader title={quote ? "Quotations" : order ? "Sales orders" : "Sales history"}>
        <Link className={primaryBtn} to={quote ? "/sales/quote" : "/sales/new"}>
          + {tr(quote ? "Create quotation" : "Create bill")}
        </Link>
        <Link className={secondaryBtn} to="/sales/orders">
          {tr("Sales orders")}
        </Link>
        <Link className={secondaryBtn} to="/sales/held">
          {tr("Held bills")}
        </Link>
      </PageHeader>
      <Card>
        <Text
          label="Invoice, name or phone"
          value={text}
          set={(v) => {
            type(v);
            move(1);
          }}
        />
        <div className="my-2 flex flex-wrap gap-2">
          {[
            ["Today", day()],
            ["Yesterday", day(-1)],
            ["This week", day(-((new Date(day()).getUTCDay() + 6) % 7))],
            ["This month", day().slice(0, 7) + "-01"],
            ["All dates", ""],
          ].map(([name, from]) => (
            <button
              key={name}
              className={secondaryBtn}
              onClick={() => set({ from, to: name === "Yesterday" ? from : from ? day() : "" })}
            >
              {tr(name)}
            </button>
          ))}
        </div>
        <details>
          <summary>
            {tr("Filters")} {filters.from} {filters.to}
          </summary>
          <div className={grid}>
            {["from", "to"].map((k) => (
              <Text
                key={k}
                label={k === "from" ? "From" : "To"}
                type="date"
                value={filters[k] || ""}
                set={(v) => set({ [k]: v })}
              />
            ))}
            <Field label="Location">
              <select
                className={inputClass}
                value={filters.godownId || ""}
                onChange={(e) => set({ godownId: e.target.value })}
              >
                <option value="">{tr("All locations")}</option>
                {places.data?.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </Field>
            {summary.data && (
              <Field label="Employee">
                <select
                  className={inputClass}
                  value={filters.employee || ""}
                  onChange={(e) => set({ employee: e.target.value })}
                >
                  <option value="">{tr("All")}</option>
                  {summary.data.staff.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} #{g.id}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {!order && !quote && (
              <Field label="Payment">
                <select
                  className={inputClass}
                  value={filters.payment}
                  onChange={(e) => set({ payment: e.target.value })}
                >
                  {Object.entries({
                    "": "All",
                    paid: "Paid",
                    part: "Partially paid",
                    unpaid: "Unpaid",
                    due: "Pending payments",
                  }).map(([k, v]) => (
                    <option key={k} value={k}>
                      {tr(v)}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {!quote && (
              <Check value={!!filters.cancellation} set={(v) => set({ cancellation: v ? "1" : "" })}>
                {tr("Cancellation requested")}
              </Check>
            )}
          </div>
        </details>
      </Card>
      <ErrorText error={list.error} />
      {list.isLoading && <Loading />}
      {list.data?.count === 0 && <p>{tr("Nothing matches these filters")}</p>}
      {list.data?.rows.map((d) => (
        <Row key={d.id} d={d} />
      ))}
      <Pages page={page} move={move} more={(list.data?.count ?? 0) > page * 30} />
    </div>
  );
}
export function Customers({ pending = false }: { pending?: boolean }) {
  const tr = useText(),
    [term, search] = useState(""),
    q = useDebounced(term),
    [page, move] = useState(1),
    client = useQueryClient();
  const list = useQuery({
    queryKey: ["sales", "customers", pending, q, page],
    queryFn: () =>
      api<Customer[]>(
        "/sales/customers?q=" + encodeURIComponent(q) + "&page=" + page + (pending ? "&pending=1" : ""),
      ),
  });
  const places = useGodowns(),
    [place, set] = useState(0),
    [buyer, edit] = useState(blankBuyer());
  const godownId = place || places.data?.find((g) => g.isActive)?.id;
  const create = useMutation({
    mutationFn: () => api("/sales/customers", { method: "POST", body: { buyer, godownId } }),
    onSuccess: () => {
      changes(client);
      edit(blankBuyer());
      search("");
      move(1);
    },
  });
  return (
    <div className="space-y-3">
      <PageHeader title={pending ? "Pending payments" : "Customers · Khata"} />
      <Card>
        <Text
          label="Find by name or phone"
          value={term}
          set={(v) => {
            search(v);
            move(1);
          }}
        />
        {!pending && (
          <details>
            <summary>+ {tr("New customer")}</summary>
            <Field label="Location">
              <select value={godownId} className={inputClass} onChange={(e) => set(Number(e.target.value))}>
                {places.data
                  ?.filter((g) => g.isActive)
                  .map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
              </select>
            </Field>
            <BuyerFields profile value={buyer} set={edit} />
            <button
              className={primaryBtn + " mt-3"}
              disabled={create.isPending}
              onClick={() => create.mutate()}
            >
              {tr("Save customer")}
            </button>
            {create.isSuccess && <p>{tr("Saved")}</p>}
          </details>
        )}
      </Card>
      {list.isLoading && <Loading />}
      {list.data?.length === 0 && <p>{tr(pending ? "No pending payments" : "No customers found")}</p>}
      <ErrorText error={list.error || create.error} />
      {list.data?.map((c) => (
        <Link
          key={c.id}
          to={"/sales/customers/" + c.id}
          className="flex flex-wrap justify-between gap-2 rounded-xl border bg-white p-4"
        >
          <b>
            {c.name} · {c.phone || "#" + c.id}
          </b>
          <span>
            {c.godown.name} · {tr("Due")} <b>{inr(c.balance)}</b>
            {Number(c.advance) > 0 && (
              <>
                {" "}
                · {tr("Advance")} {inr(c.advance)}
              </>
            )}
          </span>
          <span className="w-full text-sm">
            {tr("Last payment")} · {c.lastPayment || "—"}{" "}
            {c.dueDate && (
              <>
                {" "}
                · {tr("Due date")} {c.dueDate}
              </>
            )}
          </span>
        </Link>
      ))}
      <Pages page={page} move={move} more={list.data?.length === 30} />
    </div>
  );
}
type Outstanding = {
  id: number;
  document: Sale;
  name: string;
  untracked: number;
  variantId: number;
  reason: string;
};
function Count({ line }: { line: Outstanding }) {
  const tr = useText(),
    client = useQueryClient(),
    [open, toggle] = useState(false),
    [reason, explain] = useState(""),
    [qty, change] = useState("");
  const doc = line.document;
  const q = useQuery({
    queryKey: ["sales", "count", line.id],
    enabled: open,
    queryFn: () => api<Item>("/sales/items/" + line.variantId + "?godownId=" + doc.godown.id),
  });
  const mutation = useMutation({
    mutationFn: () =>
      api("/sales/documents/" + doc.id + "/actions", {
        method: "POST",
        requestId: newKey(),
        body: {
          action: "RECONCILE",
          lineId: line.id,
          reason,
          ...(qty !== "" && { physical: Number(qty), stockVersion: q.data?.version }),
        },
      }),
    onSuccess: () => changes(client),
  });
  return (
    <Card>
      <Link to={"/sales/view/" + doc.id} className="font-bold text-green-800">
        {doc.number} · {line.name} × {line.untracked}
      </Link>
      <p>
        {doc.godown.name} · {doc.creator.name} · {displayDate(doc.issuedAt)} · {line.reason}
      </p>
      <button className={secondaryBtn} onClick={() => toggle(!open)}>
        {tr("Check count")}
      </button>
      {open && (
        <div>
          <p>{tr("Count what is here now. Earlier sales will not be deducted again.")}</p>
          <p>
            {tr("Recorded")} {q.data?.physicalQty} · {tr("Reserved")} {q.data?.held}
          </p>
          <Text label="Physical quantity now" type="number" value={qty} set={change} />
          <Text label="Reason" value={reason} set={explain} />
          <button
            className={primaryBtn}
            disabled={mutation.isPending || !q.data || !reason.trim()}
            onClick={() => {
              if (window.confirm(tr("Confirm this count?"))) mutation.mutate();
            }}
          >
            {tr(qty === "" ? "Use a newer verified count" : "Confirm physical count")}
          </button>
          <ErrorText error={q.error || mutation.error} />
        </div>
      )}
    </Card>
  );
}
type AccessState = { active: boolean; role: string; locations: string[] };
type Activity = {
  id: string;
  createdAt: string;
  userId: number;
  name: string;
  role?: string;
  action: string;
  kind: string;
  targetId: number;
  customerId?: number;
  label: string;
  location?: string;
  amount?: string;
  details: {
    before?: AccessState;
    after?: AccessState;
    reason?: string;
    method?: string;
    fields?: string[];
    pieces?: number;
    discount?: string;
    linked?: string;
  };
};
const actions: Record<string, string> = {
  ACCOUNT_CREATED: "Created account",
  ACCOUNT_UPDATED: "Changed account",
  PASSWORD_RESET: "Reset password",
  CUSTOMER_CREATED: "Added customer",
  PRODUCT_ADDED: "Added product",
  SALES_SETTINGS: "Changed sales settings",
  BILL: "Created bill",
  QUOTE: "Created quotation",
  ORDER: "Created order",
  PAYMENT: "Payment received",
  REVERSAL: "Payment reversed",
  CANCEL: "Cancelled",
  SALE: "Stock sale",
  ALLOCATION: "Payment allocated",
  REQUEST_CANCEL: "Requested cancellation",
  CONVERTED: "Converted",
  RECONCILE: "Checked stock",
};

function TeamActivity({ date, staff }: { date: string; staff: Summary["staff"] }) {
  const tr = useText();
  const [expanded, toggle] = useState(false),
    [employee, choose] = useState(""),
    [page, move] = useState(1);
  const activity = useQuery({
    queryKey: ["sales", "activity", date, employee, page],
    enabled: expanded && !!date,
    queryFn: () =>
      api<{ rows: Activity[]; more: boolean }>(
        "/sales/activity?day=" + date + "&page=" + page + (employee ? "&employee=" + employee : ""),
      ),
  });
  const access = (state: AccessState) =>
    [tr(state.role), tr(state.active ? "Active" : "Inactive"), ...state.locations].join(" · ");
  return (
    <Card>
      <button
        className="flex w-full min-h-11 items-center justify-between font-semibold"
        aria-expanded={expanded}
        onClick={() => toggle(!expanded)}
      >
        {tr("Team activity")}
        <span aria-hidden>{expanded ? "−" : "+"}</span>
      </button>
      {expanded && (
        <>
          <Field label="Employee">
            <select
              className={inputClass}
              aria-label={tr("Employee")}
              value={employee}
              onChange={(e) => {
                choose(e.target.value);
                move(1);
              }}
            >
              <option value="">{tr("All employees")}</option>
              {staff.map((x) => (
                <option value={x.id} key={x.id}>
                  {x.name} #{x.id}
                </option>
              ))}
            </select>
          </Field>
          {activity.isLoading && <Loading />}
          <ErrorText error={activity.error} />
          {activity.data?.rows.map((a) => {
            const d = a.details;
            const title = actions[a.action === "ISSUE" ? a.kind : a.action] ?? a.action;
            const to = ["BILL", "QUOTE", "ORDER"].includes(a.kind)
              ? "/sales/view/" + a.targetId
              : a.customerId
                ? "/sales/customers/" + a.customerId
                : a.action === "CUSTOMER_CREATED"
                  ? "/sales/customers/" + a.targetId
                  : "";
            return (
              <div key={a.id} className="space-y-1 break-words border-b py-3">
                <p className="text-sm">
                  {displayDate(a.createdAt)} · {a.name} #{a.userId} {a.role && tr(a.role)}{" "}
                  {a.location && " · " + a.location}
                </p>
                <p>
                  <b>{tr(title)}</b>{" "}
                  {to ? (
                    <Link className="underline" to={to}>
                      {a.label}
                    </Link>
                  ) : (
                    a.label
                  )}{" "}
                  {a.kind === "CHANGE" && "#" + a.targetId} {a.amount && inr(a.amount)}{" "}
                  {d.method && tr(d.method)}{" "}
                  {d.pieces != null && (d.pieces > 0 ? "+" : "") + d.pieces + " " + tr("pieces")}
                </p>
                {d.before && (
                  <p>
                    {tr("Before")} · {access(d.before)}
                  </p>
                )}
                {d.after && (
                  <p>
                    {tr("After")} · {access(d.after)}
                  </p>
                )}
                {d.fields && <p>{d.fields.map((field) => field.replace(/([A-Z])/g, " $1")).join(", ")}</p>}
                {Number(d.discount) > 0 && (
                  <p>
                    {tr("Discount")} · {inr(d.discount!)}
                  </p>
                )}
                {(d.reason || d.linked) && (
                  <p>
                    {d.reason} {d.linked}
                  </p>
                )}
              </div>
            );
          })}
          {activity.data?.rows.length === 0 && <p>{tr("No activity on this date")}</p>}
          <Pages page={page} move={move} more={!!activity.data?.more} />
        </>
      )}
    </Card>
  );
}

export function Daily() {
  const tr = useText(),
    [date, select] = useState(day()),
    q = useSummary(date),
    [page, move] = useState(1);
  const list = useQuery({
    queryKey: ["sales", "untracked", page],
    queryFn: () => api<Outstanding[]>("/sales/untracked?page=" + page),
  });
  return (
    <div className="space-y-3">
      <PageHeader title="Sales & collections">
        <Link className={secondaryBtn} to="/sales/settings">
          {tr("Business settings")}
        </Link>
      </PageHeader>
      <Text type="date" label="Date" value={date} set={select} />
      <ErrorText error={q.error || list.error} />
      {q.data && (
        <>
          <Card>
            {tr("Outstanding")} {inr(q.data.outstanding)} · {tr("Pending deliveries")} {q.data.deliveries} ·{" "}
            {tr("Pending quotations")} {q.data.quotations}
          </Card>
          <TeamActivity key={date} date={date} staff={q.data.staff} />
          {q.data.groups.map((g) => (
            <Card key={g.employeeId + "/" + g.godownId}>
              <b>
                {g.employee} #{g.employeeId} · {g.location} · {g.bills} {tr("Bills")}
              </b>
              <p>
                {tr("Sales")} {inr(g.sales)} · {tr("Collected")} {inr(g.collected)} · {tr("Refunds")}{" "}
                {inr(g.refunds)}
              </p>
            </Card>
          ))}
          {!q.data.groups.length && <p>{tr("No transactions on this date")}</p>}
        </>
      )}
      <h2 className="text-lg font-semibold">{tr("Physical counts pending")}</h2>
      {list.data?.map((l) => (
        <Count key={l.id} line={l} />
      ))}
      <Pages page={page} move={move} more={list.data?.length === 30} />
    </div>
  );
}
export function Business() {
  const q = useQuery({ queryKey: ["sales", "settings"], queryFn: () => api<Settings>("/sales/settings") });
  return q.data ? <Edit initial={q.data} /> : q.error ? <ErrorText error={q.error} /> : <Loading />;
}
function Edit({ initial }: { initial: Settings }) {
  const [data, set] = useState(initial),
    tr = useText(),
    client = useQueryClient();
  const save = useMutation({
    mutationFn: () => api("/sales/settings", { method: "PUT", body: data }),
    onSuccess: () => changes(client),
  });
  const fields = {
    name: "Business name",
    address: "Address",
    phone: "Phone",
    gstin: "GSTIN",
    billPrefix: "Bill prefix",
    quotePrefix: "Quotation prefix",
    startMonth: "First month of financial year",
    terms: "Terms and conditions",
    footer: "Receipt footer",
    bank: "Bank details",
    upi: "UPI ID",
    discountLimit: "Maximum combined staff discount %",
    gstRate: "GST rate %",
  };
  return (
    <>
      <PageHeader title="Business settings" />
      <Card className="space-y-3">
        <p>{tr("Check tax registration and rates with your accountant before issuing tax invoices.")}</p>
        <div className={grid}>
          {Object.entries(fields).map(([key, label]) => (
            <Text
              key={key}
              label={label}
              value={String(data[key as keyof Settings])}
              set={(v) => set({ ...data, [key]: key === "startMonth" ? Number(v) : v })}
            />
          ))}
          <Select
            label="Logo"
            value={data.logo}
            set={(logo) => set({ ...data, logo })}
            options={["full", "compact", "none"]}
          />
          <Select
            label="GST"
            value={data.taxMode}
            set={(taxMode) => set({ ...data, taxMode })}
            options={["OFF", "INCLUSIVE", "EXCLUSIVE"]}
          />
          <Select
            label="Tax split"
            value={data.taxSplit}
            set={(taxSplit) => set({ ...data, taxSplit })}
            options={["LOCAL", "INTERSTATE"]}
          />
        </div>
        <Check value={data.allowManual} set={(allowManual) => set({ ...data, allowManual })}>
          {tr("Allow Admin to bill unrecorded stock")}
        </Check>
        <Check value={data.allowUnpriced} set={(allowUnpriced) => set({ ...data, allowUnpriced })}>
          {tr("Allow staff to negotiate items without a list price")}
        </Check>
        <ErrorText error={save.error} />
        <button className={primaryBtn} disabled={save.isPending} onClick={() => save.mutate()}>
          {tr("Save settings")}
        </button>
        {save.isSuccess && <p>{tr("Saved")}</p>}
      </Card>
    </>
  );
}
