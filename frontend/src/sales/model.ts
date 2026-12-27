import type { QueryClient } from "@tanstack/react-query";
export type Buyer = {
  type: string;
  name: string;
  business: string;
  phone: string;
  address: string;
  gstin: string;
};
export type Customer = Buyer & {
  id: number;
  balance: string;
  advance: string;
  lastPayment?: string;
  dueDate?: string;
  godown: { id: number; name: string };
};
export type Discount = { mode: string; value: string };
// Older held bills and saved invoices only have the option text.
export type VariantOption = {
  option: string;
  swatch?: {
    name: string | null;
    code: string | null;
    hex: string | null;
    sampleImageId: number | null;
    library: { brandId: number; id: number } | null;
  } | null;
};
export type Item = VariantOption & {
  id: number;
  name: string;
  model: string;
  sku: string;
  imageId: number | null;
  price: string | null;
  available: number;
  counted: boolean;
  held: number;
  version: string;
  physicalQty: number;
  previous?: string;
};
export type Line = VariantOption & {
  variantId: number;
  name: string;
  model: string;
  quantity: number;
  discount: Discount;
  rate: string;
  hsn: string;
  physical?: number;
  untracked: number;
  stockVersion: string;
};
export type Kind = "BILL" | "ORDER" | "QUOTE";
export type Payment = {
  notes?: string;
  paymentDate?: string;
  amount: string;
  reference: string;
  confirmed: boolean;
  method: string;
};
export const blankPayment = (): Payment => ({ method: "Cash", reference: "", confirmed: false, amount: "" });
export const blankBuyer = (): Buyer => ({
  type: "Walk-in",
  name: "",
  business: "",
  phone: "",
  address: "",
  gstin: "",
});
export const discount = (): Discount => ({ mode: "₹", value: "0" });
export function blankForm(kind: Kind, godownId: number) {
  return {
    kind,
    godownId,
    buyer: blankBuyer(),
    items: [] as Line[],
    discount: discount(),
    deliveryCharge: "0",
    installation: "0",
    other: "0",
    otherNote: "",
    reason: "",
    round: false,
    manualReason: "",
    manualConfirmed: false,
    terms: "",
    advance: "0",
    cashTendered: "0",
    saveCustomer: false,
    dueDate: "",
    payments: [] as Payment[],
    deliveryType: "Pickup",
    deferred: false,
    validUntil: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
    expected: "",
    recipient: "",
    contact: "",
    address: "",
    driver: "",
    driverPhone: "",
    vehicle: "",
    instructions: "",
  };
}
export type Form = ReturnType<typeof blankForm> & { customerId?: number; sourceId?: number };
export type Draft = { form: Form; mode: string; payment: Payment[] };
export type Totals = {
  subtotal: string;
  total: string;
  fees: string;
  tax: string;
  discount: string;
  roundOff: string;
  paid: string;
  balance: string;
  change: string;
  lines: (Item & Line & { amount: string; reduction: string })[];
};
export type Sale = {
  id: number;
  kind: Kind;
  status: string;
  number: string;
  issuedAt: string;
  validUntil?: string;
  delivery: string;
  customerId: number | null;
  customer: Customer | null;
  buyer?: string;
  godown: { id: number; name: string };
  creator: { name: string };
  balance: string;
  total: string;
  paid: string;
  refunded: string;
  credit: string;
  events: {
    id: number;
    action: string;
    amount?: string;
    method: string;
    createdAt: string;
    user: { id: number; name: string };
    details: {
      actor?: { id: number; name: string; role: string };
      reason?: string;
      manualReason?: string;
      override?: unknown[];
    };
  }[];
};
export type Detail = Sale & {
  snapshot: { form: Form; totals: Totals; employee: string; location: string; source: string };
  successor?: { number: string; id: number };
  lines: {
    id: number;
    variantId: number;
    quantity: number;
    dispatched: number;
    delivered: number;
    reserved: number;
    untracked: number;
    returns: { id: number; status: string }[];
  }[];
};
export type Settings = {
  name: string;
  phone: string;
  address: string;
  gstin: string;
  logo: string;
  billPrefix: string;
  quotePrefix: string;
  startMonth: number;
  terms: string;
  footer: string;
  bank: string;
  upi: string;
  discountLimit: string;
  allowUnpriced: boolean;
  allowManual: boolean;
  taxMode: string;
  taxSplit: string;
  gstRate: string;
};
export const inr = (v: string | number) =>
  "₹" + Number(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const displayDate = (v: string) =>
  new Date(v).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
export const day = (offset = 0) =>
  new Date(Date.now() + 19800000 + offset * 86400000).toISOString().slice(0, 10);
export function changes(client: QueryClient) {
  for (const key of [
    "sales",
    "products",
    "product",
    "stock-summary",
    "stock-levels",
    "dashboard",
    "best-sellers",
    "availability",
    "movements",
    "stock",
    "variant-search",
    "stock-availability",
    "stock-requests",
    "godowns",
  ])
    void client.invalidateQueries({ queryKey: [key] });
}
export function standard(line: Line): Line {
  const copy = { ...line, untracked: 0, stockVersion: "" };
  delete copy.physical;
  return copy;
}
export function copyForm(d: Detail, kind: Kind, link: boolean): Form {
  const { sourceId: _source, ...form } = d.snapshot.form;
  return {
    ...form,
    dueDate: "",
    kind,
    ...(link && { sourceId: d.id }),
    // A customer saved at checkout gets an ID after the original form was filled in.
    ...(d.customerId != null && { customerId: d.customerId }),
    items: form.items.map((line) => {
      const saved = d.snapshot.totals.lines.find((item) => item.id === line.variantId);
      return standard({ ...line, option: saved?.option ?? line.option, swatch: saved?.swatch });
    }),
    payments: [],
    manualConfirmed: false,
    manualReason: "",
    cashTendered: "0",
    reason: "",
    saveCustomer: false,
    validUntil: blankForm(kind, form.godownId).validUntil,
  };
}
export const stockException = (line: Line) => line.physical !== undefined || line.untracked > 0;
export const paise = (v: string) => (/^\d+(\.\d{1,2})?$/.test(v) ? Math.round(Number(v) * 100) : 0);
export function settlement(mode: string, amount: string, parts: Payment[]) {
  return mode === "Credit" || !paise(amount)
    ? []
    : mode === "Split"
      ? parts
      : [{ ...parts[0]!, amount, method: mode }];
}
export function preferred(type: string) {
  return (
    localStorage.getItem("ss-print-" + (type === "Walk-in" || type === "Individual" ? "retail" : "bulk")) ||
    (type === "Walk-in" || type === "Individual" ? "80" : "A4")
  );
}
export function remember(type: string, format: string) {
  localStorage.setItem(
    "ss-print-" + (type === "Walk-in" || type === "Individual" ? "retail" : "bulk"),
    format,
  );
}
export const newKey = () =>
  crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(5))).join("-");
