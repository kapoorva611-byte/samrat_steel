import { useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { ErrorText, Field, inputClass, secondaryBtn, primaryBtn } from "../components/ui";
import { useText } from "../language";
import Swatch from "../components/Swatch";
import {
  type Discount,
  type Buyer,
  type Customer,
  type Payment,
  type Item,
  type VariantOption,
  type Line,
  standard,
  inr,
  stockException,
} from "./model";
import { useDebounced } from "../hooks";
export const grid = "grid gap-3 sm:grid-cols-2";
export function Text({
  label,
  value,
  set,
  type = "text",
  hint = "",
}: {
  label: string;
  value: string;
  set: (v: string) => void;
  type?: string;
  hint?: string;
}) {
  const tr = useText();
  return (
    <Field label={label}>
      <input
        className={inputClass}
        value={value}
        type={type === "money" ? "text" : type}
        inputMode={type === "money" ? "decimal" : type === "number" ? "numeric" : undefined}
        placeholder={tr(hint)}
        onFocus={(e) => {
          if (type === "money") e.target.select();
        }}
        onChange={(e) => set(e.target.value)}
      />
    </Field>
  );
}
export function Select({
  label,
  value,
  set,
  options,
}: {
  label: string;
  value: string;
  set: (v: string) => void;
  options: string[];
}) {
  const tr = useText();
  return (
    <Field label={label}>
      <select className={inputClass} value={value} onChange={(e) => set(e.target.value)}>
        {options.map((o) => (
          <option key={o} value={o}>
            {o === "58" || o === "80" ? o + " mm" : tr(o)}
          </option>
        ))}
      </select>
    </Field>
  );
}
export function Check({
  value,
  set,
  children,
}: {
  value: boolean;
  set: (v: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
      <input
        type="checkbox"
        className="size-5 shrink-0 accent-green-700"
        checked={value}
        onChange={(e) => set(e.target.checked)}
      />
      {children}
    </label>
  );
}
export function DiscountInput({
  label,
  value,
  set,
}: {
  label: string;
  value: Discount;
  set: (v: Discount) => void;
}) {
  const tr = useText();
  return (
    <div className="flex items-end gap-1">
      <Text type="money" label={label} value={value.value} set={(v) => set({ ...value, value: v })} />
      <select
        aria-label={tr(label) + " ₹ / %"}
        className={inputClass + " !w-16 !px-1"}
        value={value.mode}
        onChange={(e) => set({ ...value, mode: e.target.value })}
      >
        <option>₹</option>
        <option>%</option>
      </select>
    </div>
  );
}
export function PaymentInput({
  part,
  set,
  method = true,
  details = false,
}: {
  details?: boolean;
  part: Payment;
  set: (p: Payment) => void;
  method?: boolean;
}) {
  const tr = useText();
  return (
    <div className="space-y-2">
      {method && (
        <div className={grid}>
          <Select
            label="Payment method"
            options={["Cash", "UPI", "Bank transfer", "Card"]}
            value={part.method}
            set={(value) => set({ ...part, method: value, confirmed: false, reference: "" })}
          />
          <Text
            label="Received"
            type="money"
            value={part.amount}
            set={(amount) => set({ ...part, amount, confirmed: false })}
          />
        </div>
      )}
      {part.method !== "Cash" && (
        <>
          <Text
            label="Transaction reference"
            value={part.reference}
            set={(reference) => set({ ...part, reference, confirmed: false })}
          />
          <Check value={part.confirmed} set={(confirmed) => set({ ...part, confirmed })}>
            {tr("I checked that the payment was received")}
          </Check>
        </>
      )}
      {details && (
        <details>
          <summary>{tr("Payment details")}</summary>
          <div className={grid}>
            <Text
              label="Payment date"
              type="date"
              value={part.paymentDate ?? ""}
              set={(paymentDate) => set({ ...part, paymentDate })}
            />
            <Text label="Notes" value={part.notes ?? ""} set={(notes) => set({ ...part, notes })} />
          </div>
        </details>
      )}
    </div>
  );
}
export function BuyerFields({
  value,
  set,
  credit = false,
  profile = false,
}: {
  value: Buyer;
  set: (v: Buyer) => void;
  credit?: boolean;
  profile?: boolean;
}) {
  const tr = useText();
  return (
    <div className="space-y-2">
      <p className="text-sm">
        {tr(
          credit
            ? "For credit, select a saved customer or enter name and phone."
            : profile
              ? "Only a name is needed."
              : "Skip these details for a walk-in customer.",
        )}
      </p>
      <div className={grid}>
        <Text label="Customer name" value={value.name} set={(name) => set({ ...value, name })} />
        <Text
          type="tel"
          label="Phone"
          hint={credit ? "" : "Optional"}
          value={value.phone}
          set={(phone) => set({ ...value, phone })}
        />
      </div>
      <details>
        <summary className="min-h-11 py-2">{tr("More details (optional)")}</summary>
        <div className={grid}>
          <Select
            label="Customer type"
            value={value.type}
            set={(type) => set({ ...value, type })}
            options={["Walk-in", "Individual", "Retailer", "Wholesale", "School", "Institution"]}
          />
          <Text
            label="Business name"
            value={value.business}
            set={(business) => set({ ...value, business })}
          />
          <Text label="Address" value={value.address} set={(address) => set({ ...value, address })} />
          <Text label="GSTIN" value={value.gstin} set={(gstin) => set({ ...value, gstin })} />
        </div>
      </details>
    </div>
  );
}
export function CustomerSearch({ id, pick }: { id: number; pick: (v: Customer) => void }) {
  const [term, set] = useState("");
  const q = useDebounced(term.trim());
  const customers = useQuery({
    queryKey: ["sales", "people", id, q],
    enabled: !!id && !!q,
    queryFn: () => api<Customer[]>("/sales/customers?godownId=" + id + "&q=" + encodeURIComponent(q)),
  });
  return (
    <div>
      <Text label="Find by name or phone" value={term} set={set} />
      <ErrorText error={customers.error} />
      {q &&
        customers.data?.map((c) => (
          <button
            key={c.id}
            className="block w-full border-b py-3 text-left font-medium"
            onClick={() => pick(c)}
          >
            {[c.name, c.phone || "#" + c.id, inr(c.balance)].join(" · ")}
          </button>
        ))}
    </div>
  );
}
export function SaleOption({ item }: { item: VariantOption }) {
  const tr = useText();
  const { option, swatch } = item;
  if (!swatch) return option ? <span className="block text-sm font-medium">{option}</span> : null;
  const { name, code, hex, library, sampleImageId } = swatch;
  return (
    <span className="my-1 flex min-w-0 items-center gap-2 text-sm font-semibold leading-snug">
      {(code || hex || sampleImageId || library) && (
        <Swatch
          name={name}
          code={code}
          hex={hex}
          sampleImageId={sampleImageId}
          library={library ?? undefined}
        />
      )}
      <span className="min-w-0 break-words">
        {!name && code ? tr("Colour code") + " " : ""}
        {option || tr("Colour")}
      </span>
    </span>
  );
}

export function ProductPhoto({ item }: { item: Pick<Item, "imageId" | "name"> }) {
  return item.imageId ? (
    <img
      className="size-14 shrink-0 rounded-lg bg-white object-contain"
      loading="lazy"
      alt=""
      src={"/api/images/" + item.imageId + "/thumb"}
    />
  ) : (
    <span className="grid size-12 shrink-0 place-items-center rounded-lg bg-green-50 font-semibold text-green-800">
      {item.name.slice(0, 2).toUpperCase()}
    </span>
  );
}
export function QuickAdd({
  name,
  godownId,
  done,
  cancel,
}: {
  name: string;
  godownId: number;
  done: (item: Item) => void;
  cancel: () => void;
}) {
  const tr = useText();
  const [data, set] = useState({ name, brand: "", model: "", category: "", colour: "" });
  const save = useMutation({
    mutationFn: () => api<Item>("/sales/items", { method: "POST", body: { ...data, godownId } }),
    onSuccess: done,
  });
  const fields = {
    name: "Product name",
    brand: "Brand",
    model: "Model code",
    category: "Category",
    colour: "Colour",
  };
  return (
    <div className="space-y-3 rounded-xl border p-3">
      <p>{tr("Save this product to the catalogue. Stock stays uncounted.")}</p>
      <div className={grid}>
        {Object.entries(fields).map(([k, label]) => (
          <Text
            key={k}
            label={label}
            value={data[k as keyof typeof data]}
            set={(v) => set({ ...data, [k]: v })}
          />
        ))}
      </div>
      <ErrorText error={save.error} />
      <button
        disabled={save.isPending || !data.name.trim()}
        className={primaryBtn}
        onClick={() => save.mutate()}
      >
        {tr("Save and add to bill")}
      </button>{" "}
      <button className={secondaryBtn} disabled={save.isPending} onClick={cancel}>
        {tr("Cancel")}
      </button>
    </div>
  );
}

export function Shortage({
  line,
  item,
  set,
  admin,
  allowManual,
  godownId,
}: {
  line: Line;
  item: Item;
  set: (v: Line) => void;
  admin: boolean;
  allowManual: boolean;
  godownId: number;
}) {
  const tr = useText();
  const [others, check] = useState(false);
  const locations = useQuery({
    queryKey: ["sales", "availability", line.variantId],
    enabled: others,
    queryFn: () =>
      api<{ godowns: { godown: string; godownId: number; quantity: number }[] }>(
        "/stock/availability/" + line.variantId,
      ),
  });
  const outside = locations.data?.godowns.filter((g) => g.godownId !== godownId && g.quantity > 0);
  const gap = line.quantity - item.available;
  const valid = stockException(line) && item.version === line.stockVersion;
  if (gap <= 0 && !stockException(line)) return null;
  return (
    <div className="mt-2 space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      <b>
        {!item.counted ? tr("Not counted") : tr("Available") + " " + item.available} · {tr("Reserved")}{" "}
        {item.held} · {tr("Requested")} {line.quantity}
      </b>
      {stockException(line) && !valid && <p>{tr("Stock changed. Check again.")}</p>}
      <div className="flex flex-wrap gap-2">
        {admin && gap > 0 && (
          <>
            <button
              className={secondaryBtn}
              onClick={() => set({ ...standard(line), stockVersion: item.version, physical: 0 })}
            >
              {tr(item.counted ? "Update physical stock and continue" : "Enter physical count")}
            </button>
            {allowManual && (
              <button
                className={secondaryBtn}
                onClick={() => set({ ...standard(line), stockVersion: item.version, untracked: gap })}
              >
                {tr(
                  item.available
                    ? "Bill remaining quantity from unrecorded stock"
                    : "Bill from unrecorded stock",
                )}{" "}
                · {gap}
              </button>
            )}
          </>
        )}
        <button className="min-h-11 underline" onClick={() => check(!others)}>
          {tr("Check other godowns")}
        </button>
        <button
          className="min-h-11 underline"
          onClick={() => {
            set(standard(line));
            document.getElementById("qty-" + line.variantId)?.focus();
          }}
        >
          {tr("Change quantity")}
        </button>
      </div>
      {others && (
        <div>
          <ErrorText error={locations.error} />
          {outside?.map((g) => g.godown + " · " + g.quantity).join(", ") ||
            tr(locations.isFetching ? "Checking…" : "No other stock available")}
        </div>
      )}
      {admin && valid && line.physical !== undefined && (
        <>
          <Text
            label="Physical quantity before this sale"
            type="number"
            value={String(line.physical || "")}
            set={(v) => set({ ...line, physical: Number(v) })}
          />
          {line.physical >= line.quantity + item.held ? (
            <p>
              {tr("Adjustment")} +{line.physical - item.physicalQty} · {tr("After sale")}{" "}
              {line.physical - line.quantity}
            </p>
          ) : (
            <p>{tr("Count must cover this sale and reservations.")}</p>
          )}
        </>
      )}
      {admin && valid && line.untracked > 0 && (
        <p>
          {tr("From stock")} {item.available} · {tr("Count pending")} {line.untracked}
        </p>
      )}
      {stockException(line) && (
        <button className="min-h-11 underline" onClick={() => set(standard(line))}>
          {tr("Use recorded stock only")}
        </button>
      )}
    </div>
  );
}
