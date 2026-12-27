import { z } from "zod";
import { Prisma } from "../../generated/prisma/client.js";
import { AppError } from "../../errors.js";

export const D = Prisma.Decimal;
export type Money = Prisma.Decimal;
export const money = (n: Money) => n.toFixed(2);
const rounded = (n: Money) => n.toDecimalPlaces(2, D.ROUND_HALF_UP);
export function ensure(condition: unknown, message: string, status = 400): asserts condition {
  if (!condition) throw new AppError(message, status);
}
export const id = z.number().int().positive().max(2147483647);
export const amount = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, "Enter rupees with up to two decimal places");
const positive = amount.refine((s) => new D(s).gt(0), "Enter an amount above zero");
const percent = amount.refine((s) => new D(s).lte(100), "Maximum 100%");
const text = (n = 120) => z.string().trim().max(n).default("");
const gstin = text(15)
  .transform((s) => s.toUpperCase())
  .refine((s) => !s || /^[0-9]{2}[A-Z0-9]{13}$/.test(s), "Check GSTIN");
const date = z.union([z.literal(""), z.iso.date()]).default("");
export const today = (d = new Date()) => new Date(d.getTime() + 19800000).toISOString().slice(0, 10);
export const settingsSchema = z
  .object({
    name: z.string().trim().min(1).max(100).default("Samrat Steel"),
    address: text(350),
    phone: text(50),
    gstin,
    logo: z.enum(["full", "compact", "none"]).default("full"),
    billPrefix: z
      .string()
      .regex(/^[A-Z0-9-]{1,10}$/)
      .default("SS"),
    quotePrefix: z
      .string()
      .regex(/^[A-Z0-9-]{1,10}$/)
      .default("QT"),
    startMonth: z.number().int().min(1).max(12).default(4),
    terms: text(1600),
    footer: text(300),
    bank: text(250),
    upi: text(90),
    taxMode: z.enum(["OFF", "INCLUSIVE", "EXCLUSIVE"]).default("OFF"),
    taxSplit: z.enum(["LOCAL", "INTERSTATE"]).default("LOCAL"),
    gstRate: percent.default("0"),
    allowManual: z.boolean().default(true),
    discountLimit: percent.default("0"),
    allowUnpriced: z.boolean().default(false),
  })
  .refine(
    (s) => s.taxMode === "OFF" || !!(s.gstin && s.address && new D(s.gstRate).gt(0)),
    "Enter business address, GSTIN and GST rate before enabling GST",
  )
  .refine(
    (s) =>
      s.billPrefix !== s.quotePrefix &&
      ![s.billPrefix, s.quotePrefix].some((p) => ["SO", "RC", "OB"].includes(p)),
    "Use separate prefixes. SO, RC and OB are reserved.",
  );
export type Settings = z.infer<typeof settingsSchema>;
export const customerSchema = z.object({
  type: z
    .enum(["Walk-in", "Individual", "Retailer", "Wholesale", "School", "Institution"])
    .default("Walk-in"),
  name: text(),
  business: text(),
  address: text(350),
  gstin,
  phone: text(25)
    .transform((s) => s.replace(/[ ()+-]/g, ""))
    .refine((s) => !s || /^\d{7,15}$/.test(s), "Check phone number"),
});
export const method = z.enum(["Cash", "UPI", "Bank transfer", "Card"]);
export const payment = z
  .object({
    method,
    amount: positive,
    reference: text(80),
    notes: text(400),
    paymentDate: date.refine((d) => !d || d <= today(), "Payment date cannot be in the future"),
    confirmed: z.boolean().default(false),
  })
  .refine((p) => p.method === "Cash" || p.confirmed, "Check the payment was received before recording it");
const discount = z.object({ mode: z.enum(["₹", "%"]), value: amount }).default({ mode: "₹", value: "0" });
export const formSchema = z
  .object({
    kind: z.enum(["BILL", "QUOTE", "ORDER"]),
    godownId: id,
    sourceId: id.optional(),
    customerId: id.optional(),
    buyer: customerSchema.prefault({}),
    saveCustomer: z.boolean().default(false),
    manualReason: text(300),
    manualConfirmed: z.boolean().default(false),
    cashTendered: amount.default("0"),
    items: z
      .array(
        z.object({
          variantId: id,
          physical: z.number().int().min(0).max(2147483647).optional(),
          stockVersion: text(120),
          untracked: z.number().int().nonnegative().max(1000000).default(0),
          name: text(240),
          model: text(90),
          option: text(300),
          quantity: id.max(1000000),
          rate: positive,
          discount,
          hsn: text(16),
        }),
      )
      .min(1)
      .max(150),
    discount,
    deliveryCharge: amount.default("0"),
    installation: amount.default("0"),
    other: amount.default("0"),
    otherNote: text(),
    round: z.boolean().default(false),
    payments: z.array(payment).max(8).default([]),
    deferred: z.boolean().default(false),
    deliveryType: z.enum(["Pickup", "Home", "Institution"]).default("Pickup"),
    recipient: text(),
    contact: text(30),
    address: text(350),
    expected: date,
    vehicle: text(40),
    driver: text(),
    driverPhone: text(30),
    instructions: text(400),
    expectedAdvance: amount.optional(),
    dueDate: date,
    validUntil: date,
    advance: amount.default("0"),
    terms: text(1600),
    reason: text(300),
  })
  .strict();
export type Form = z.infer<typeof formSchema>;
export type Item = {
  id: number;
  counted: boolean;
  physicalQty: number;
  held: number;
  version: string;
  name: string;
  model: string;
  option: string;
  swatch: {
    name: string | null;
    code: string | null;
    hex: string | null;
    sampleImageId: number | null;
    library: { brandId: number; id: number } | null;
  } | null;
  sku: string;
  price: string | null;
  imageId: number | null;
  available: number;
};
function off(discount: Form["discount"], base: Money) {
  const value = new D(discount.value);
  const sum = discount.mode === "%" ? rounded(base.mul(value).div(100)) : value;
  ensure(sum.gte(0) && sum.lt(base), "Discount must be less than the item or bill value");
  return sum;
}
export function calculate(form: Form, products: Item[], config: Settings, admin: boolean) {
  const ids = form.items.flatMap((i) => (i.variantId ? [i.variantId] : []));
  ensure(new Set(ids).size === ids.length, "Combine lines for the same colour and size");
  const limit = new D(config.discountLimit);
  let subtotal = new D(0),
    net = new D(0);
  const items = form.items.map((line) => {
    ensure(line.untracked <= line.quantity, "Untracked amount exceeds quantity");
    if (line.untracked || line.physical !== undefined) {
      ensure(admin && form.kind === "BILL", "Only Admin can make stock exceptions", 403);
      ensure(!line.untracked || config.allowManual, "Unrecorded billing is disabled", 403);
      ensure(!line.untracked || line.physical === undefined, "Choose one stock action");
    }
    const product = products.find((p) => p.id === line.variantId);
    ensure(product, "Product is unavailable. Choose an active product.");
    const gross = new D(line.rate).mul(line.quantity);
    const discount = off(line.discount, gross);
    subtotal = subtotal.plus(gross);
    net = net.plus(gross.minus(discount));
    return { product, line, gross, discount };
  });
  const overall = off(form.discount, net);
  const fees = D.sum(form.deliveryCharge, form.installation, form.other);
  ensure(!Number(form.other) || form.otherNote, "Explain the other charge");
  const gst = new D(config.taxMode === "OFF" ? "0" : config.gstRate);
  let tax = new D(0),
    taxable = new D(0),
    allocated = new D(0),
    running = new D(0),
    exceptional = false;
  function taxed(n: Money) {
    const part = rounded(n.mul(gst).div(config.taxMode === "INCLUSIVE" ? gst.add(100) : 100));
    const base = config.taxMode === "INCLUSIVE" ? n.minus(part) : n;
    taxable = taxable.add(base);
    tax = tax.add(part);
    return { tax: money(part), taxable: money(base), amount: money(base.plus(part)) };
  }
  const lines = items.map(({ line, product, gross, discount }, index) => {
    running = running.plus(gross.minus(discount));
    const share = index === items.length - 1 ? overall : rounded(overall.mul(running).div(net));
    const reduction = discount.plus(share.minus(allocated));
    allocated = share;
    const effective = gross.minus(reduction);
    ensure(effective.gt(0), "Discount leaves a zero price");
    const listed = product.price && new D(product.price).gt(0) ? new D(product.price) : null;
    const base = listed ? D.max(listed, line.rate).mul(line.quantity) : gross;
    const override = !listed || !listed.equals(line.rate);
    const outside =
      (!listed && !config.allowUnpriced) ||
      effective.lt(rounded(base.mul(new D(100).minus(limit)).div(100))) ||
      !!(listed && new D(line.rate).gt(listed));
    if (outside) exceptional = true;
    ensure(
      admin || !outside,
      !listed
        ? "Ask Admin to set a selling price"
        : "Rate or combined discount exceeds your limit for " + product.name,
      403,
    );
    return {
      ...line,
      ...product,
      override,
      exceptional: outside,
      reduction: money(reduction),
      gross: money(gross),
      ...taxed(effective),
    };
  });
  const charges = taxed(fees);
  const raw = taxable.plus(tax);
  const total = form.round ? raw.toDecimalPlaces(0, D.ROUND_HALF_UP) : raw;
  ensure(total.gt(0) && total.lt("1000000000000"), "Check the bill total");
  const paid = form.payments.reduce((a, p) => a.add(p.amount), new D(0));
  ensure(!paid.gt(total), "Received more than the bill amount");
  ensure(form.kind === "BILL" || !form.payments.length, "Only bills can receive payments");
  const cash = form.payments.filter((p) => p.method === "Cash").reduce((a, p) => a.add(p.amount), new D(0));
  const tender = new D(form.cashTendered);
  ensure(tender.isZero() || (cash.gt(0) && tender.gte(cash)), "Check the cash received");
  const local = config.taxSplit === "LOCAL",
    half = rounded(tax.div(2));
  return {
    lines,
    change: tender.isZero() ? "0.00" : money(tender.minus(cash)),
    subtotal: money(subtotal),
    discount: money(subtotal.minus(net).plus(overall)),
    overall: money(overall),
    fees: money(fees),
    charges,
    taxable: money(taxable),
    tax: money(tax),
    cgst: local ? money(half) : "0.00",
    sgst: local ? money(tax.minus(half)) : "0.00",
    igst: local ? "0.00" : money(tax),
    roundOff: money(total.minus(raw)),
    total: money(total),
    paid: money(paid),
    balance: form.kind === "BILL" ? money(total.minus(paid)) : "0.00",
    exceptional,
  };
}
export type Snapshot = {
  advanceUsed?: string;
  config: Settings;
  form: Form;
  totals: ReturnType<typeof calculate>;
  employee: string;
  location: string;
  source: string;
};
