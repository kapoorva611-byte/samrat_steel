import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AppError } from "../../errors.js";
import type { Snapshot } from "./pricing.js";

const escape = (v: unknown) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const join = (...v: unknown[]) => v.filter(Boolean).map(escape).join(" · ");
const date = (v: Date) =>
  v.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
const currency = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rs = (v: string) => "₹" + currency.format(Number(v));
const units =
  "Zero One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen Fifteen Sixteen Seventeen Eighteen Nineteen".split(
    " ",
  );
function words(n: number): string {
  for (const [unit, label] of [
    [10000000, "Crore"],
    [100000, "Lakh"],
    [1000, "Thousand"],
    [100, "Hundred"],
  ] as const) {
    if (n >= unit) return words(Math.floor(n / unit)) + " " + label + (n % unit ? " " + words(n % unit) : "");
  }
  return n < 20
    ? units[n]!
    : ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"][
        Math.floor(n / 10)
      ]! + (n % 10 ? " " + units[n % 10] : "");
}
const asset = (p: string) =>
  readFileSync(resolve(process.env.SALES_ASSET_ROOT || "../frontend", p)).toString("base64");
const logo = (name: string) =>
  '<img alt="Samrat Steel" src="data:image/png;base64,' +
  asset("public/brand/samrat-steel-" + name + ".png") +
  '">';
type Format = "58" | "80" | "A4";
let printing = 0;
async function render(body: string, format: Format) {
  const thermal = format !== "A4";
  const styles = [400, 600]
    .map(
      (weight) =>
        "@font-face{font-family:Plex;font-weight:" +
        weight +
        ";src:url(data:font/woff;base64," +
        asset("node_modules/@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-" + weight + "-normal.woff") +
        ")}",
    )
    .join("");
  const css =
    styles +
    `
 *{box-sizing:border-box} body{margin:0;color:#162d29;font:13px/1.43 Plex,Arial,"Nirmala UI",sans-serif;overflow-wrap:anywhere}
 header,section,.row{display:flex;justify-content:space-between;gap:10px}header{padding:0 0 16px;border-bottom:3px solid #155843}
 header img{width:190px;height:45px;object-fit:contain;object-position:left center;display:block;margin-bottom:6px}
 header>div:first-child{max-width:55%}header>div:last-child{text-align:right}
 h1,h2,p{margin:0}h1{font-size:22px;letter-spacing:.04em;color:#155843}h2{font-size:16px}
 small{display:block;font-size:11px;color:#405953}strong,b,h1,h2,th{font-weight:600}
 section{margin:16px 0}section>div{width:48%}.label{letter-spacing:.1em;font-weight:600;color:#155843;font-size:11px;text-transform:uppercase;margin-bottom:3px}
 table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:12px;font-variant-numeric:tabular-nums}
 th,td{text-align:right;vertical-align:top;padding:8px 5px;border-bottom:1px solid #d7e3dc}
 thead{display:table-header-group}th{background:#e3f0ea;color:#124f3b}tr,.item,.row,footer{break-inside:avoid}th:first-child,td:first-child{text-align:left}
 .row{margin:2px 0}.row b{text-align:right}.total{font-size:17px;padding:6px 0;border-block:1px solid}
 .summary{break-inside:avoid}.note{white-space:pre-wrap;font-size:12px;margin-top:8px}
 footer{margin-top:40px;display:flex;justify-content:space-between}footer span{min-width:30%;padding-top:6px;border-top:1px solid}
 body{print-color-adjust:exact;-webkit-print-color-adjust:exact}
 ` +
    (thermal
      ? `
 body{width:${format}mm;padding:2.5mm 3mm;color:black;font-size:${format === "58" ? 10 : 12}px;line-height:1.24}
 header,section{display:block;margin:0;padding:4px 0;border-bottom:1px dashed}header,header>div:last-child{text-align:center}
 header>div:first-child,section>div{width:100%;max-width:none}header img{width:11mm;height:auto;margin:0 auto 2px}
 .label,small,.note,h1,h2{color:black;font-size:inherit}h1,h2{margin:3px 0;font-size:1.18em}
 .item{border-bottom:1px dashed;padding:4px 0}.total{font-size:1.2em}.row{gap:4px}.row b{flex-shrink:0;max-width:60%}
 `
      : "");
  if (printing >= 3) throw new AppError("Printer busy. Try again shortly.", 503);
  printing++;
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      chromiumSandbox: true,
      ...(process.env.SALES_CHROME_PATH
        ? { executablePath: process.env.SALES_CHROME_PATH }
        : { channel: "chrome" }),
    });
    const page = await browser.newPage({ offline: true, javaScriptEnabled: false });
    await page.emulateMedia({ media: "print" });
    await page.setContent(
      '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; style-src &#39;unsafe-inline&#39;; img-src data:; font-src data:"><style>' +
        css +
        "</style><body>" +
        body +
        "</body>",
    );
    const height = await page.evaluate(async () => {
      await document.fonts.ready;
      return Math.ceil(document.body.getBoundingClientRect().height) + 3;
    });
    return await page.pdf(
      thermal
        ? { width: format + "mm", height: Math.min(15000, height) + "px", printBackground: false }
        : {
            format: "A4",
            printBackground: true,
            margin: { top: "14mm", right: "13mm", bottom: "16mm", left: "13mm" },
            displayHeaderFooter: true,
            headerTemplate: "<span></span>",
            footerTemplate:
              '<div style="font:10px Arial;width:100%;text-align:center;color:#555"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
          },
    );
  } catch {
    throw new AppError("Could not print. Check the local Chrome installation and fonts.", 503);
  } finally {
    printing--;
    await browser?.close();
  }
}

export async function printDocument(
  doc: { number: string; issuedAt: Date; kind: string; snapshot: Snapshot },
  format: Format,
) {
  const { config: c, form: f, totals: t, location, source } = doc.snapshot,
    b = f.buyer;
  const small = format !== "A4",
    quote = doc.kind === "QUOTE",
    bill = doc.kind === "BILL";
  const title = quote
    ? "QUOTATION"
    : !bill
      ? "SALES ORDER"
      : c.taxMode !== "OFF"
        ? "TAX INVOICE"
        : "SALES BILL";
  const row = (key: string, v: string, always = false) =>
    Number(v) || always ? '<div class="row"><span>' + escape(key) + "</span><b>" + rs(v) + "</b></div>" : "";
  const line = (v: unknown) => (v ? "<p>" + escape(v) + "</p>" : "");
  const head = `<header><div>${c.logo === "none" ? "" : logo(small ? "ss-black" : c.logo === "compact" ? "ss" : "logo")}
 ${small || c.logo !== "full" || c.name !== "Samrat Steel" ? "<h2>" + escape(c.name) + "</h2>" : ""}
 ${line(c.address)}${line(c.phone)}${line(c.gstin && "GSTIN " + c.gstin)}</div><div><h1>${title}</h1>
 <b>${escape(doc.number)}</b>${line(date(doc.issuedAt))}${line(location)}${line(source && "From " + source)}
 ${quote ? line("Valid until " + f.validUntil) : ""}</div></header>
 <section><div><div class="label">Customer</div><b>${join(b.business, b.name) || "Walk-in"}</b>${line(b.phone)}${line(b.address)}${line(b.gstin && "GSTIN " + b.gstin)}</div>
 <div><div class="label">${escape(f.deliveryType)}${f.deliveryType === "Pickup" ? "" : " delivery"}</div>${join(f.recipient, f.contact)}${line(f.address)}${line(f.expected && "Expected " + f.expected)}${line(f.instructions)}</div></section>`;
  const rows = t.lines
    .map((l, i) => {
      const item =
        "<b>" +
        (i + 1) +
        ". " +
        escape(l.name) +
        "</b><small>" +
        join(l.model, l.option, l.hsn && "HSN " + l.hsn) +
        "</small>";
      return small
        ? `<div class="item">${item}<div class="row"><span>${l.quantity} × ${rs(l.rate)}</span><b>${rs(l.amount)}</b></div>${row("Discount", l.reduction)}${row("GST", l.tax)}</div>`
        : `<tr><td>${item}</td><td>${l.quantity}</td><td>${rs(l.rate)}</td><td>${rs(l.reduction)}</td><td>${rs(l.tax)}</td><td><b>${rs(l.amount)}</b></td></tr>`;
    })
    .join("");
  const table = small
    ? rows
    : '<table><thead><tr><th style="width:35%">Product / Model</th><th style="width:7%">Qty</th><th>Rate</th><th>Discount</th><th>GST</th><th style="width:17%">Amount</th></tr></thead><tbody>' +
      rows +
      "</tbody></table>";
  const [rupees, paise] = t.total.split(".").map(Number);
  const spelled = "Rupees " + words(rupees!) + (paise ? " and " + words(paise) + " Paise" : "") + " Only";
  const notes =
    (small ? "" : '<div class="label">In words</div><b>' + spelled + "</b>") +
    f.payments
      .map((p) => line(p.method + "  " + rs(p.amount) + (p.reference ? " · " + p.reference : "")))
      .join("") +
    (Number(t.change) ? row("Cash tendered", f.cashTendered) + row("Change", t.change) : "") +
    line(c.bank) +
    line(c.upi && "UPI " + c.upi);
  const totals =
    row("Subtotal", t.subtotal, true) +
    row("Discount", "-" + t.discount) +
    row("Delivery", f.deliveryCharge) +
    row("Installation", f.installation) +
    row(f.otherNote || "Other", f.other) +
    (c.taxMode === "OFF"
      ? ""
      : row("Taxable value", t.taxable, true) +
        line("GST " + c.gstRate + "% · " + c.taxMode) +
        row("CGST", t.cgst) +
        row("SGST", t.sgst) +
        row("IGST", t.igst)) +
    row("Round-off", t.roundOff) +
    '<div class="total">' +
    row("Total", t.total, true) +
    "</div>" +
    (bill
      ? row("Paid at issue", t.paid, true) +
        row("Advance applied", doc.snapshot.advanceUsed ?? "0") +
        row("Due at issue", t.balance, true)
      : row("Advance required", f.advance));
  return render(
    head +
      table +
      (small
        ? totals + notes
        : '<section class="summary"><div>' + notes + "</div><div>" + totals + "</div></section>") +
      '<div class="note">' +
      escape(f.terms || c.terms) +
      "</div>" +
      line(c.footer) +
      (small ? "" : "<footer><span>Customer signature</span><span>Authorised signatory</span></footer>"),
    format,
  );
}

export function printStatement(s: {
  customer: { name: string; phone: string | null };
  entries: {
    paymentDate?: string | undefined;
    date: Date;
    number: string;
    action: string;
    billed: string;
    received: string;
    balance: string;
    method: string | null;
  }[];
  due: string;
  advance: string;
  balance: string;
}) {
  return render(
    `<header><div>${logo("logo")}</div><div><h1>STATEMENT</h1>${join(s.customer.name, s.customer.phone)}</div></header>
 <table><thead><tr><th>Date</th><th>Document</th><th>Activity</th><th>Billed</th><th>Received</th><th>Balance</th></tr></thead><tbody>
 ${s.entries.map((e) => `<tr><td>${escape(e.paymentDate || new Date(e.date.getTime() + 19800000).toISOString().slice(0, 10))}</td><td>${escape(e.number)}</td><td>${join(e.action === "ISSUE" ? "BILL" : e.action.replaceAll("_", " "), e.method)}</td><td>${rs(e.billed)}</td><td>${rs(e.received)}</td><td>${rs(e.balance)}</td></tr>`).join("")}</tbody></table>
 <h2>Outstanding · ${rs(s.due)}</h2>Advance · ${rs(s.advance)} &nbsp; Net balance · ${rs(s.balance)}`,
    "A4",
  );
}
export function printPayment(p: {
  id: number;
  number: string;
  date: Date;
  paymentDate?: string;
  customer: string;
  phone: string | null;
  location: string;
  employee: string;
  method: string;
  amount: string;
  reference: string | null;
  notes?: string;
  voided: boolean;
  advance?: string;
  allocations?: { number: string; amount: string }[];
}) {
  return render(
    `<header><div>${logo("logo")}</div><div><h1>PAYMENT RECEIPT</h1>RCPT-${p.id} · ${escape(p.number)}</div></header>
 ${p.voided ? "<h2>REVERSED · No longer valid</h2>" : ""}
 <p>Customer · ${join(p.customer, p.phone)}</p>
 <p>Payment date · ${escape(p.paymentDate || date(p.date))}</p>
 <h2>${rs(p.amount)} · ${join(p.method, p.reference)}</h2>
 <p>Rupees ${escape(words(Math.floor(Number(p.amount))))}${Number(p.amount.split(".")[1]) ? " and " + words(Number(p.amount.split(".")[1])) + " paise" : ""} only</p>
 ${p.allocations?.length ? `<table><thead><tr><th>Applied to</th><th>Amount</th></tr></thead><tbody>${p.allocations.map((a) => `<tr><td>${escape(a.number)}</td><td>${rs(a.amount)}</td></tr>`).join("")}</tbody></table>` : ""}
 ${Number(p.advance) > 0 ? `<p>Received as advance · ${rs(p.advance!)}</p>` : ""}
 <p>Received by · ${join(p.employee, p.location)}</p><p>Recorded · ${date(p.date)}</p>`,
    "A4",
  );
}
