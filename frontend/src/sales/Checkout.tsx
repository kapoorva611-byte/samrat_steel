import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search, Plus, Trash2, Printer, Pause } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../auth";
import { useDebounced } from "../hooks";
import { useText } from "../language";
import { Card, ErrorText, Field, inputClass, primaryBtn, secondaryBtn } from "../components/ui";
import type { Godown } from "../types";
import {
  BuyerFields,
  Check,
  CustomerSearch,
  DiscountInput,
  PaymentInput,
  ProductPhoto,
  SaleOption,
  QuickAdd,
  Select,
  Shortage,
  Text,
  grid,
} from "./controls";
import {
  blankPayment,
  blankBuyer,
  changes,
  discount,
  inr,
  newKey,
  paise,
  preferred,
  remember,
  settlement,
  standard,
  stockException,
  type Detail,
  type Draft,
  type Form,
  type Item,
  type Line,
  type Settings,
  type Totals,
  type Kind,
} from "./model";

function activeForm(draft: Draft) {
  return draft.form.items.length > 0 || !!draft.form.buyer.name;
}
export function Checkout({
  initial,
  draftKey,
  locations,
  settings,
}: {
  initial: Draft;
  draftKey?: string;
  locations: Godown[];
  settings: Settings;
}) {
  const { user, can } = useAuth(),
    admin = user?.role === "Admin";
  const tr = useText(),
    navigate = useNavigate(),
    client = useQueryClient();
  const [key] = useState(() => draftKey ?? newKey());
  const [draft, setDraft] = useState(initial);
  const { form, mode, payment } = draft;
  const { kind, godownId, buyer, items } = form;
  const bill = kind === "BILL",
    quote = kind === "QUOTE";
  const discountsAllowed = admin || Number(settings.discountLimit) > 0;
  const place = locations.find((g) => g.id === godownId);
  const [term, search] = useState(""),
    [adding, addNew] = useState(false);
  const q = useDebounced(term.trim());
  const customerPanel = useRef<HTMLDetailsElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [paper, pickPaper] = useState("");
  const format = paper || preferred(buyer.type);
  const update = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const set = (patch: Partial<Form>) => setDraft((d) => ({ ...d, form: { ...d.form, ...patch } }));
  const replace = (i: number, item: Line) =>
    set({ items: items.map((l, j) => (j === i ? item : l)), manualConfirmed: false });
  const add = (item: Item) => {
    const existing = items.findIndex((l) => l.variantId === item.id);
    if (existing >= 0)
      replace(existing, { ...standard(items[existing]), quantity: items[existing].quantity + 1 });
    else
      set({
        items: [
          ...items,
          {
            variantId: item.id,
            name: item.name,
            model: item.model,
            option: item.option,
            swatch: item.swatch,
            quantity: 1,
            rate: item.price ?? "",
            hsn: "",
            discount: discount(),
            stockVersion: "",
            untracked: 0,
          },
        ],
        manualConfirmed: false,
      });
    search("");
    addNew(false);
    input.current?.focus();
  };
  const options = useQuery({
    queryKey: ["sales", "items", godownId, q, form.customerId],
    queryFn: ({ signal }) =>
      api<Item[]>(
        "/sales/items?godownId=" +
          godownId +
          "&q=" +
          encodeURIComponent(q) +
          (form.customerId ? "&customerId=" + form.customerId : ""),
        { signal },
      ),
    enabled: !!place,
  });
  // The server prices the entire basket, including the distribution of bill discounts.
  const basket = JSON.stringify({
    ...form,
    buyer: {},
    payments: [],
    cashTendered: "0",
    manualConfirmed: false,
    manualReason: "",
    instructions: "",
    terms: "",
  });
  const settled = useDebounced(basket);
  const ready =
    !!place &&
    !!items.length &&
    items.every((i) => paise(i.rate) > 0 && Number.isInteger(i.quantity) && i.quantity > 0);
  const review = useQuery({
    queryKey: ["sales", "preview", settled],
    enabled: ready && settled === basket,
    staleTime: 0,
    retry: false,
    gcTime: 0,
    queryFn: ({ signal }) =>
      api<Totals>("/sales/preview", { method: "POST", body: JSON.parse(settled), signal }),
  });
  const totals = ready && settled === basket ? review.data : undefined;
  const account = useQuery({
    queryKey: ["sales", "balance", form.customerId],
    enabled: !!form.customerId,
    queryFn: () => api<{ due: string; advance: string }>("/sales/customers/" + form.customerId + "/balance"),
  });
  const advance = bill ? Math.min(paise(account.data?.advance ?? ""), paise(totals?.total ?? "")) : 0;
  const payable = paise(totals?.total ?? "") - advance;
  const payments = bill && totals ? settlement(mode, (payable / 100).toFixed(2), payment) : [];
  const cash = payments.filter((p) => p.method === "Cash").reduce((n, p) => n + paise(p.amount), 0);
  const due = payable - payments.reduce((n, p) => n + paise(p.amount), 0);
  const needCustomer = bill && due > 0 && !form.customerId;
  useEffect(() => {
    if (needCustomer && customerPanel.current) customerPanel.current.open = true;
  }, [needCustomer]);
  const exception = items.some(stockException);
  const invalidStock =
    bill &&
    totals?.lines.some((l) => {
      if (!stockException(l)) return l.quantity > l.available;
      if (!admin || l.version !== l.stockVersion || l.quantity <= l.available) return true;
      return l.physical !== undefined
        ? l.physical < l.quantity + l.held
        : !settings.allowManual || l.untracked !== l.quantity - l.available;
    });
  const problem = !items.length
    ? ""
    : !ready
      ? "Check the rate and quantity"
      : invalidStock
        ? "Check the stock for the marked items"
        : exception && (!form.manualConfirmed || !form.manualReason.trim())
          ? "Check the physical stock and enter a reason"
          : !totals
            ? ""
            : bill && form.customerId && !account.data
              ? "Checking previous balance"
              : bill && due < 0
                ? "Payment exceeds the bill total"
                : bill &&
                    due > 0 &&
                    !form.customerId &&
                    (!(buyer.name.trim() || buyer.business.trim()) || !buyer.phone.trim())
                  ? "Enter customer name and phone for credit"
                  : payments.some((p) => !paise(p.amount) || (p.method !== "Cash" && !p.confirmed))
                    ? "Check the payment details"
                    : "";
  const pending = useRef(Promise.resolve());
  const save = useMutation({
    mutationFn: (d: Draft) => {
      const write = () =>
        api<void>("/sales/drafts/" + key, {
          method: "PUT",
          body: { data: d, godownId: d.form.godownId, kind: d.form.kind },
        });
      pending.current = pending.current.then(write, write);
      return pending.current;
    },
    onSuccess: () => void client.invalidateQueries({ queryKey: ["sales", "drafts"] }),
  });
  const autosave = save.mutate;
  useEffect(() => {
    if (!activeForm(draft)) return;
    if (!draftKey && !new URLSearchParams(window.location.search).has("draft")) {
      window.history.replaceState(window.history.state, "", window.location.pathname + "?draft=" + key);
    }
    const flush = () => {
      if (navigator.onLine)
        void fetch("/api/sales/drafts/" + key, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          keepalive: true,
          body: JSON.stringify({ data: draft, godownId, kind }),
        }).catch(() => {});
    };
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, [draft, key, godownId, kind, draftKey]);
  const submit = useMutation({
    mutationFn: async (print: boolean) => {
      const final = {
        ...form,
        expectedAdvance: bill ? (advance / 100).toFixed(2) : undefined,
        payments,
        cashTendered: cash ? form.cashTendered || "0" : "0",
      };
      const doc = await api<Detail>("/sales/documents", {
        method: "POST",
        requestId: key,
        body: { form: final, expected: totals?.total },
      });
      return { doc, print };
    },
    onSuccess: ({ doc, print }) => {
      changes(client);
      remember(buyer.type, format);
      navigate("/sales/view/" + doc.id + (print ? "?print=" + format : ""), { replace: true });
    },
    onError: () => {
      void client.invalidateQueries({ queryKey: ["sales", "balance"] });
      void client.invalidateQueries({ queryKey: ["sales", "preview"] });
      void client.invalidateQueries({ queryKey: ["sales", "items"] });
    },
  });
  const active = !!place && !submit.isPending && !submit.isSuccess;
  useEffect(() => {
    if (!active || (!draft.form.items.length && !draft.form.buyer.name && !draftKey)) return;
    const timer = setTimeout(() => autosave(draft), 650);
    return () => clearTimeout(timer);
  }, [draft, active, autosave, draftKey]);
  function convert(next: Kind) {
    set({ kind: next, dueDate: "", items: items.map(standard), manualReason: "", manualConfirmed: false });
  }
  function confirm(print: boolean) {
    if (!totals || problem || submit.isPending) return;
    const msg = [
      tr(quote ? "Confirm quotation" : bill ? "Confirm bill" : "Confirm order"),
      place?.name,
      inr(totals.total),
      bill ? tr(form.deferred ? "Reserve for delivery" : "Hand over goods now") : "",
      exception ? tr("Verify all stock exceptions") : "",
    ]
      .filter(Boolean)
      .join(" · ");
    if (window.confirm(msg)) submit.mutate(print);
  }
  const text = (field: keyof Form, label: string, type = "text") => (
    <Text
      key={field}
      label={label}
      value={String(form[field] ?? "")}
      type={type}
      set={(v) => set({ [field]: v })}
    />
  );
  return (
    <fieldset disabled={submit.isPending} className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">
            {tr(quote ? "Create quotation" : bill ? "Create bill" : "Sales order")}
          </h1>
          <span role="status" className="text-sm text-gray-500">
            {save.isPending ? tr("Saving…") : save.isSuccess ? tr("Draft saved") : ""}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {!form.sourceId && (
            <button className={secondaryBtn} onClick={() => convert(quote ? "BILL" : "QUOTE")}>
              {tr(quote ? "Switch to bill" : "Save as quotation")}
            </button>
          )}
          <Link className={secondaryBtn} to="/sales/held">
            {tr("Held bills")}
          </Link>
          <button
            disabled={!items.length || save.isPending}
            hidden={!items.length}
            onClick={() => save.mutate(draft, { onSuccess: () => navigate("/sales/held") })}
            className={secondaryBtn}
          >
            <Pause size={16} />
            {tr("Hold")}
          </button>
        </div>
      </div>
      <ErrorText error={save.error} />
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_285px] xl:grid-cols-[minmax(0,1fr)_314px]">
        <div className="min-w-0 space-y-4">
          <Card>
            <div className={grid}>
              <Field label="Location">
                <select
                  disabled={!!form.sourceId}
                  value={godownId}
                  className={inputClass}
                  onChange={(e) =>
                    set({
                      godownId: Number(e.target.value),
                      items: items.map(standard),
                      buyer: blankBuyer(),
                      customerId: undefined,
                      manualConfirmed: false,
                    })
                  }
                >
                  {locations.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </Field>
              <details
                ref={customerPanel}
                className="self-end rounded-xl border border-gray-200 px-3 py-1.5 sm:open:col-span-2"
              >
                <summary className="flex min-h-9 cursor-pointer items-center justify-between font-medium">
                  {buyer.name || buyer.business || tr("Walk-in")}{" "}
                  <span className="text-green-700">{tr(form.customerId ? "Change" : "+ Customer")}</span>
                </summary>
                <div className="space-y-2 pb-3">
                  {form.customerId ? (
                    <p>
                      {[buyer.phone || "#" + form.customerId, buyer.business, buyer.address]
                        .filter(Boolean)
                        .join(" · ")}{" "}
                      {!form.sourceId && (
                        <button
                          className={secondaryBtn}
                          onClick={() => set({ customerId: undefined, buyer: blankBuyer() })}
                        >
                          {tr("Change")}
                        </button>
                      )}
                    </p>
                  ) : (
                    <>
                      <CustomerSearch
                        id={godownId}
                        pick={(c) =>
                          set({
                            customerId: c.id,
                            buyer: {
                              name: c.name,
                              business: c.business,
                              address: c.address,
                              phone: c.phone ?? "",
                              type: c.type,
                              gstin: c.gstin,
                            },
                          })
                        }
                      />
                      <BuyerFields credit={needCustomer} value={buyer} set={(v) => set({ buyer: v })} />
                      {!needCustomer && (
                        <Check value={form.saveCustomer} set={(saveCustomer) => set({ saveCustomer })}>
                          {tr("Save customer")}
                        </Check>
                      )}
                    </>
                  )}
                </div>
              </details>
            </div>
            <div className="relative mt-4">
              <Search className="absolute left-3 top-4 text-gray-500" size={21} />
              <input
                className={inputClass + " !h-14 !pl-11 !text-lg"}
                autoFocus
                ref={input}
                aria-label={tr("Find an item")}
                placeholder={tr("Search name, brand, model, SKU or colour")}
                value={term}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && q === term.trim() && options.data?.[0]) {
                    e.preventDefault();
                    add(options.data[0]);
                  }
                }}
                onChange={(e) => {
                  search(e.target.value);
                  addNew(false);
                }}
              />
            </div>
            {!admin && items.length > 0 && (
              <p className="mt-2 text-sm">
                {discountsAllowed
                  ? tr("Maximum discount") + " · " + settings.discountLimit + "%"
                  : tr("Use the listed rate. Ask Admin for a discount.")}
              </p>
            )}
            <ErrorText error={options.error} />
            {adding ? (
              <QuickAdd
                name={term.trim()}
                godownId={godownId}
                cancel={() => addNew(false)}
                done={(p) => {
                  changes(client);
                  add(p);
                }}
              />
            ) : (
              <>
                {!term && (
                  <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-gray-500">
                    {tr("Quick picks")}
                  </p>
                )}
                <div
                  className={
                    term
                      ? "mt-2 grid max-h-72 overflow-auto divide-y divide-gray-100"
                      : "mt-2 flex snap-x gap-2 overflow-x-auto pb-1"
                  }
                >
                  {term.trim() === q &&
                    options.data?.slice(0, term ? 24 : 8).map((p) => (
                      <button
                        key={p.id}
                        className={
                          "flex min-h-16 items-center gap-2 rounded-lg p-2 text-left hover:bg-green-50 " +
                          (!term
                            ? "w-60 max-w-full shrink-0 snap-start border border-gray-200 sm:w-[clamp(13rem,(100%_-_1rem)/3,15rem)]"
                            : "")
                        }
                        onClick={() => add(p)}
                      >
                        <ProductPhoto item={p} />
                        <span className="min-w-0 flex-1">
                          <b className="block truncate">{p.name}</b>
                          <SaleOption item={p} />
                          <span className="block break-words text-xs text-gray-600">
                            {term ? p.model + " · " : ""}
                            {p.sku}
                          </span>
                          <span className="text-sm font-medium text-green-800">
                            {term ? place?.name + " · " : ""}
                            {p.counted ? p.available + " " + tr("available") : tr("Not counted")}
                          </span>
                          {term && p.previous && (
                            <span className="block text-sm">
                              {tr("Previous rate")} {inr(p.previous)}
                            </span>
                          )}
                        </span>
                        {term && (
                          <span className="text-sm">
                            {p.price ? inr(p.price) : ""} <Plus size={16} className="inline" />
                          </span>
                        )}
                      </button>
                    ))}
                </div>
                {term && q === term.trim() && !options.isLoading && !options.data?.length && (
                  <p>{tr("No matching products")}</p>
                )}
                {term.trim() && admin && can("catalogue.manage") && (
                  <button className={secondaryBtn + " mt-2"} onClick={() => addNew(true)}>
                    <Plus size={17} />
                    {tr("Add")} {term.trim()} · {tr("Continue billing")}
                  </button>
                )}
              </>
            )}
          </Card>
          {items.map((line, i) => {
            const t = totals?.lines[i];
            const showDiscount = discountsAllowed || Number(line.discount.value) > 0;
            const edit = (patch: Partial<Line>) => replace(i, { ...line, ...patch });
            return (
              <Card key={line.variantId} className="space-y-2">
                <div className="flex items-center gap-3">
                  {t && <ProductPhoto item={t} />}
                  <div className="min-w-0 flex-1 break-words">
                    <b>{t?.name || line.name}</b>
                    <SaleOption item={t ?? line} />
                    <p className="text-sm text-gray-600">
                      {[t?.model || line.model, t?.sku].filter(Boolean).join(" · ")}
                    </p>
                    <p className="text-sm">
                      {place?.name} ·{" "}
                      {t ? (t.counted ? t.available + " " + tr("available") : tr("Not counted")) : ""}
                    </p>
                  </div>
                  <button
                    className="grid size-11 shrink-0 place-items-center text-red-700"
                    aria-label={tr("Remove") + " " + line.name}
                    onClick={() => set({ items: items.filter((_, j) => i !== j), manualConfirmed: false })}
                  >
                    <Trash2 size={18} />
                  </button>
                </div>
                <div
                  className={
                    "grid grid-cols-2 items-end gap-2 " +
                    (showDiscount ? "lg:grid-cols-[0.65fr_1fr_1.35fr_1fr]" : "lg:grid-cols-3")
                  }
                >
                  <Field label="Qty">
                    <input
                      className={inputClass}
                      id={"qty-" + line.variantId}
                      min={1}
                      type="number"
                      inputMode="numeric"
                      value={line.quantity || ""}
                      onFocus={(e) => e.target.select()}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") input.current?.focus();
                      }}
                      onChange={(e) => replace(i, { ...standard(line), quantity: Number(e.target.value) })}
                    />
                  </Field>
                  <Text label="Rate" type="money" value={line.rate} set={(rate) => edit({ rate })} />
                  {showDiscount && (
                    <DiscountInput
                      label="Discount"
                      value={line.discount}
                      set={(discount) => edit({ discount })}
                    />
                  )}
                  <div className="break-words pb-2 text-right font-semibold">{t ? inr(t.amount) : "—"}</div>
                </div>
                {settings.taxMode !== "OFF" && (
                  <Text label="HSN" value={line.hsn} set={(hsn) => edit({ hsn })} />
                )}
                {bill && t && (
                  <Shortage
                    line={line}
                    item={t}
                    set={(l) => replace(i, l)}
                    admin={admin}
                    allowManual={settings.allowManual}
                    godownId={godownId}
                  />
                )}
                {!bill && t && t.available < line.quantity && (
                  <p className="text-sm text-amber-800">
                    {tr("To source")} {line.quantity - t.available}
                  </p>
                )}
              </Card>
            );
          })}
          {exception && admin && (
            <Card>
              <Text
                label="Reason for stock exception"
                value={form.manualReason}
                set={(manualReason) => set({ manualReason, manualConfirmed: false })}
              />
              <Check value={form.manualConfirmed} set={(manualConfirmed) => set({ manualConfirmed })}>
                {tr("I verified the physical goods and the quantities above")}
              </Check>
            </Card>
          )}
          <Card className="space-y-2">
            <details>
              <summary className="cursor-pointer py-3 font-medium">
                {tr("Delivery and pickup")} · {tr(form.deliveryType)}
              </summary>
              <Select
                label="Delivery type"
                value={form.deliveryType}
                set={(deliveryType) => set({ deliveryType, deferred: deliveryType !== "Pickup" })}
                options={["Pickup", "Home", "Institution"]}
              />
              {bill && (
                <Check value={form.deferred} set={(deferred) => set({ deferred })}>
                  {tr("Reserve now and dispatch later")}
                </Check>
              )}
              <div className={grid}>
                {text("recipient", "Recipient")}
                {text("contact", "Contact")}
                {text("address", "Delivery address")}
                {text("expected", "Expected date", "date")}
                {text("vehicle", "Vehicle number")}
                {text("driver", "Driver")}
                {text("driverPhone", "Driver phone")}
                {text("instructions", "Instructions")}
              </div>
            </details>
            <details>
              <summary className="cursor-pointer py-3 font-medium">
                {tr("Bill discount, charges and tax")} ·{" "}
                {settings.taxMode === "OFF" ? tr("GST off") : settings.gstRate + "% GST"}
              </summary>
              <div className={grid}>
                {(discountsAllowed || Number(form.discount.value) > 0) && (
                  <DiscountInput
                    label="Bill discount"
                    value={form.discount}
                    set={(discount) => set({ discount })}
                  />
                )}
                {text("deliveryCharge", "Delivery charges", "money")}
                {text("installation", "Installation", "money")}
                {text("other", "Other charges", "money")}
                {text("otherNote", "Other charge reason")}
                {text("reason", "Price note")}
                {text("terms", "Terms and conditions")}
                <Check value={form.round} set={(round) => set({ round })}>
                  {tr("Round to nearest rupee")}
                </Check>
              </div>
            </details>
          </Card>
        </div>
        <Card className="min-w-0 space-y-3 lg:sticky lg:top-4">
          <div id="bill-payment" className="flex scroll-mt-4 items-center justify-between gap-2">
            <div>
              <p>
                {tr("Total")} · {items.reduce((s, l) => s + l.quantity, 0)} {tr("pieces")}
              </p>
              <b className="break-words text-3xl text-green-800">
                {totals ? inr(totals.total) : items.length ? "—" : inr(0)}
              </b>
            </div>
          </div>
          {totals &&
            (["subtotal", "discount", "fees", "tax", "roundOff"] as const).map(
              (k) =>
                Number(totals[k]) !== 0 && (
                  <div key={k} className="flex justify-between text-sm">
                    <span>
                      {tr(
                        {
                          subtotal: "Subtotal",
                          discount: "Discount",
                          fees: "Charges",
                          tax: "GST",
                          roundOff: "Round off",
                        }[k],
                      )}
                    </span>
                    <span>{inr(totals[k])}</span>
                  </div>
                ),
            )}
          {quote && (
            <>
              {text("validUntil", "Valid until", "date")}
              {text("advance", "Advance required", "money")}
            </>
          )}
          {form.customerId && account.data && (
            <p className="rounded-lg bg-green-50 p-2 text-green-900">
              {tr("Previous dues")} {inr(account.data.due)} · {tr("Advance")} {inr(account.data.advance)}
            </p>
          )}
          <ErrorText error={account.error} />
          {bill && (
            <>
              {advance > 0 && (
                <b>
                  {tr("Advance applied")} {inr(advance / 100)} · {tr("Collect")} {inr(payable / 100)}
                </b>
              )}
              {payable > 0 && (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    {["Cash", "UPI", "Credit", "Split", "Card", "Bank transfer"].map((m) => (
                      <button
                        key={m}
                        className={mode === m ? primaryBtn : secondaryBtn}
                        onClick={() =>
                          update({ mode: m, payment: [blankPayment()], form: { ...form, cashTendered: "0" } })
                        }
                      >
                        {tr(m)}
                      </button>
                    ))}
                  </div>
                  {mode !== "Credit" &&
                    payment.map((p, i) => (
                      <div key={i}>
                        <PaymentInput
                          details
                          method={mode === "Split"}
                          part={mode === "Split" ? p : { ...p, method: mode }}
                          set={(v) => update({ payment: payment.map((a, j) => (i === j ? v : a)) })}
                        />
                        {payment.length > 1 && (
                          <button
                            className="min-h-11 text-red-700"
                            onClick={() => update({ payment: payment.filter((_, j) => j !== i) })}
                          >
                            {tr("Remove payment")}
                          </button>
                        )}
                      </div>
                    ))}
                  {mode === "Split" && payment.length < 8 && (
                    <button
                      className={secondaryBtn}
                      onClick={() =>
                        update({
                          payment: [
                            ...payment,
                            { ...blankPayment(), amount: (Math.max(due, 0) / 100).toFixed(2) },
                          ],
                        })
                      }
                    >
                      + {tr("Add payment")}
                    </button>
                  )}
                  {cash > 0 && (
                    <>
                      <Text
                        label="Cash received"
                        hint={inr(cash / 100)}
                        type="money"
                        value={form.cashTendered === "0" ? "" : form.cashTendered}
                        set={(cashTendered) => set({ cashTendered })}
                      />
                      {paise(form.cashTendered) > 0 && (
                        <b className="block">
                          {tr("Change")} {inr((paise(form.cashTendered) - cash) / 100)}
                        </b>
                      )}
                    </>
                  )}
                </>
              )}
              {due > 0 && (
                <>
                  <p className="font-medium text-amber-800">
                    {tr("Balance due")} {inr(due / 100)}
                  </p>
                  {text("dueDate", "Due date (optional)", "date")}
                </>
              )}
              <Select label="Print format" value={format} options={["58", "80", "A4"]} set={pickPaper} />
              <p className="text-sm">{tr(form.deferred ? "Reserve for delivery" : "Hand over goods now")}</p>
            </>
          )}
          <ErrorText error={review.error || submit.error} />
          {problem && <p className="text-amber-800">{tr(problem)}</p>}
          {needCustomer && problem === "Enter customer name and phone for credit" && (
            <button
              className={secondaryBtn}
              onClick={() => {
                if (customerPanel.current) {
                  customerPanel.current.open = true;
                  customerPanel.current.scrollIntoView({ block: "center" });
                  customerPanel.current.querySelector("input")?.focus();
                }
              }}
            >
              {tr("Choose customer")}
            </button>
          )}
          <button
            className={primaryBtn + " w-full !py-4"}
            disabled={!totals || !!problem || submit.isPending || review.isFetching}
            onClick={() => confirm(bill)}
          >
            {bill && <Printer size={18} />}
            {tr(
              submit.isPending
                ? "Saving…"
                : bill
                  ? "Confirm and print"
                  : quote
                    ? "Save quotation"
                    : "Confirm order",
            )}
          </button>
          {bill && (
            <button
              className={secondaryBtn + " w-full"}
              disabled={!totals || !!problem || submit.isPending || review.isFetching}
              onClick={() => confirm(false)}
            >
              {tr("Confirm without printing")}
            </button>
          )}
        </Card>
      </div>
      <div className="bill-bar fixed inset-x-0 z-20 flex items-center justify-between gap-2 border-t border-gray-200 bg-white px-3 py-2 lg:hidden">
        <b className="min-w-0 break-words">{totals ? inr(totals.total) : "—"}</b>
        <button
          className={primaryBtn}
          onClick={() => document.getElementById("bill-payment")?.scrollIntoView({ block: "start" })}
        >
          {tr(bill ? "Payment" : "Total")}
        </button>
      </div>
    </fieldset>
  );
}
