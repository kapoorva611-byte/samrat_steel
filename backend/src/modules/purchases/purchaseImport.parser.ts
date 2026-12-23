import { createRequire } from "node:module";
import { dirname } from "node:path";
import sharp from "sharp";
import { AppError } from "../../errors.js";

export type ExtractedPurchaseLine = {
  rowNumber: number;
  rawText: string;
  description: string | null;
  supplierProductCode: string | null;
  quantity: number | null;
  unitCost: string | null;
  lineSubtotal: string | null;
  taxRate: string | null;
  taxAmount: string | null;
  discountAmount: string | null;
  lineTotal: string | null;
};
export type ExtractedPurchaseInvoice = {
  rawText: string;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  subtotal: string | null;
  taxTotal: string | null;
  discountTotal: string | null;
  invoiceTotal: string | null;
  supplier: {
    name: string | null;
    address: string | null;
    phone: string | null;
    email: string | null;
    gstin: string | null;
  };
  lines: ExtractedPurchaseLine[];
  ocrUsed: boolean;
  printedQuantity: number | null;
  references: Record<string, string>;
};

function money(value: string | undefined): string | null {
  if (!value) return null;
  const normalized = value.replace(/[₹$€£,\s]/g, "").replace(/[Oo]/g, "0");
  const match = normalized.match(/^\d{1,10}(?:\.\d{1,2})?$/);
  if (!match) return null;
  const amount = Number(match[0]);
  return Number.isFinite(amount) ? amount.toFixed(2) : null;
}

function labeledMoney(text: string, labels: string[]) {
  const label = labels.join("|");
  const match = text.match(
    new RegExp(
      `(?:${label})\\s*(?:amount)?\\s*[:#-]?\\s*(?:INR|Rs\\.?|₹)?\\s*([\\d,]+(?:\\.\\d{1,2})?)`,
      "i",
    ),
  );
  return money(match?.[1]);
}

function invoiceDate(text: string) {
  const date =
    /(?:invoice|bill|inv\.?)[ \t]*date[ \t.:#-]*(\d{1,4}[/.-]\d{1,2}[/.-]\d{2,4})/i.exec(text) ??
    /^[ \t]*date[ \t.:#-]*(\d{1,4}[/.-]\d{1,2}[/.-]\d{2,4})/im.exec(text);
  if (!date?.[1]) return null;
  let [day, month, year] = date[1].split(/[./-]/).map(Number) as [number, number, number];
  if (day > 999) [year, day] = [day, year];
  if (year < 100) year += 2000;
  if (month > 12 && day <= 12) [month, day] = [day, month];
  const iso = [year, String(month).padStart(2, "0"), String(day).padStart(2, "0")].join("-");
  const parsed = new Date(iso);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(iso) ? iso : null;
}

export function extractSupplierDetails(text: string): ExtractedPurchaseInvoice["supplier"] {
  const stopAtBuyer = text.search(
    /\b(?:bill\s*to|ship\s*to|buyer\s+details|recipient|product description)\b/i,
  );
  const supplierSection = stopAtBuyer >= 0 ? text.slice(0, stopAtBuyer) : text;
  const rows = supplierSection
    .split(/\r?\n/)
    .map((row) => row.trim())
    .filter(Boolean);
  const gstin =
    supplierSection.match(/\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/i)?.[0]?.toUpperCase() ?? null;
  const email = supplierSection.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0]?.toLowerCase() ?? null;
  const phones = [...supplierSection.matchAll(/(?:\+91[\s-]?)?(?:0[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/g)].map(
    (match) => match[0].trim(),
  );
  const phone = phones.length === 1 ? phones[0]!.replace(/[\s-]/g, "") : null;
  const labeledName = supplierSection
    .match(/(?:supplier|seller|vendor|business)\s*name\s*[:#-]\s*([^\r\n]+)/i)?.[1]
    ?.trim();
  const business = rows
    .slice(0, 7)
    .map((row) => row.split(/\s+(?=(?:bill|invoice|due)\s*(?:date|no|number))/i)[0]!.trim())
    .find((row) =>
      /\b(?:PVT\.?\s*LTD|PRIVATE LIMITED|LTD|LIMITED|ENTERPRISES|INDUSTRIES|FURNITURE|TRADERS)\b/i.test(row),
    );
  let name =
    (labeledName || business)?.replace(/^(?:tax invoice|original for recipient)\s*/i, "").slice(0, 160) ||
    null;
  if (!name && gstin) {
    const gstinRow = rows.findIndex((row) => row.toUpperCase().includes(gstin));
    const candidates = rows
      .slice(Math.max(0, gstinRow - 5), gstinRow)
      .filter(
        (row) =>
          !/invoice|tax invoice|gstin|phone|mobile|email|address|bill to|ship to/i.test(row) &&
          /[A-Z]{2,}/i.test(row),
      );
    if (candidates.length === 1) name = candidates[0]!;
  }
  const addressMatch = supplierSection.match(
    /(?:registered\s+)?address\s*[:#-]\s*([^\r\n]+(?:\r?\n(?!\s*(?:gstin|phone|mobile|email|invoice|contact)\b)[^\r\n]+){0,2})/i,
  )?.[1];
  const nameIndex = rows.findIndex((row) => name && row.includes(name));
  const following = nameIndex < 0 ? [] : rows.slice(nameIndex + 1, nameIndex + 5);
  const addressRows: string[] = [];
  for (const line of following) {
    if (/\b(?:gstin|phone|mobile|email|pan|bill to|invoice no|contact)\b/i.test(line)) break;
    const left = line.split(/\s{2,}|(?:bill|due)\s*date/i)[0]!.trim();
    if (left) addressRows.push(left);
  }
  const address =
    addressMatch
      ?.replace(/\s*\r?\n\s*/g, ", ")
      .trim()
      .slice(0, 500) ||
    (addressRows.some((r) => /\b(?:area|road|nagar|street|district|bihar|\d{6})\b/i.test(r))
      ? addressRows.join(", ").slice(0, 500)
      : null);
  return { name, address, phone, email, gstin };
}

function quantity(value?: string) {
  if (!value || !/^[\d,]+(?:\.0+)?$/.test(value)) return null;
  const n = Number(value.replaceAll(",", ""));
  return Number.isInteger(n) && n > 0 && n <= 2147483647 ? n : null;
}

// HSN identifies a tax classification, never a model or a variant.
function parseLines(text: string): ExtractedPurchaseLine[] {
  const lines: ExtractedPurchaseLine[] = [];
  let headers: string[] = [];
  const hsnTable = /\bHSN\b|total\s+qty/i.test(text);
  for (const source of text.split(/\r?\n/)) {
    const rawText = source.replace(/[|¦]/g, "  ").trim().slice(0, 1500);
    if (!rawText) continue;
    const cells = rawText.split(/\s{2,}/);
    if (
      /\b(?:qty|quantity)\b/i.test(rawText) &&
      /description|product|item|particular|sku|hsn/i.test(rawText)
    ) {
      headers = cells;
      continue;
    }
    if (/^(?:sub.?total|grand total|invoice total|total\b|tax total|amount payable|add\s*:)/i.test(rawText)) {
      headers = [];
      continue;
    }
    const column = (pattern: RegExp) => cells[headers.findIndex((h) => pattern.test(h))];
    const hsn =
      hsnTable &&
      rawText.match(
        /^(.{2,250}?)\s+(\d{6,8})\s+([\d,.]+)\s+(?:pcs?\.?|nos?\.?|units?|u|sets?|ea|pieces?)?\s*(?:Rs\.?|₹)?\s*([\d,.]+)(?:\s|$)/i,
      );
    let description: string | undefined;
    let code: string | undefined;
    let qty: number | null;
    let price: string | null;
    let total: string | null = null;
    let discountAmount: string | null = null,
      lineSubtotal: string | null = null,
      taxAmount: string | null = null;
    if (hsn) {
      description = hsn[1]!
        .replace(/^[\s✓✔/\\*]+/, "")
        .replace(/^\d{1,3}[.)\s-]+\s*/, "")
        .trim();
      qty = quantity(hsn[3]);
      price = money(hsn[4]);
      const tail = rawText.slice(hsn[0].length).trim().split(/\s+/);
      // Only interpret numeric columns when the table provides matching headings.
      if (/\bdiscount\b/i.test(text) && /\btaxable\b/i.test(text) && tail.length >= 3) {
        discountAmount = money(tail[1]?.replace(/^-/, ""));
        lineSubtotal = money(tail[2]);
        if (/\bCGST\b/i.test(text) && /\bSGST\b/i.test(text) && tail.length === 7) {
          const a = money(tail[4]),
            b = money(tail[6]);
          if (a && b) taxAmount = (Number(a) + Number(b)).toFixed(2);
        }
      }
    } else if (headers.length) {
      description = column(/description|particular|^product$|^item$/i);
      code = column(/^(?:sku|item\s*code|product\s*code|code)$/i);
      qty = quantity(column(/qty|quantity/i)?.split(/\s+/)[0]);
      price = money(column(/^(?:rate|unit\s*price|price)$/i));
      total = money(column(/^(?:amount|line\s*total|total)$/i));
      if (!qty || (!description && !code)) {
        if (hsnTable) continue;
        const plain = rawText.match(
          /^(.+?)\s+([\d,]+(?:\.0+)?)\s+(?:pcs?\.?\s+|nos?\.?\s+)?([\d,]+(?:\.\d{1,2})?)(?:\s+([\d,]+(?:\.\d{1,2})?))?$/i,
        );
        if (!plain) continue;
        description = plain[1];
        qty = quantity(plain[2]);
        price = money(plain[3]);
        total = money(plain[4]);
        code = undefined;
      }
    } else continue;
    if (!description && !code) continue;
    lines.push({
      rowNumber: lines.length + 1,
      rawText,
      description: description?.slice(0, 500) || null,
      supplierProductCode: code?.slice(0, 120) || null,
      quantity: qty,
      unitCost: price,
      lineSubtotal,
      taxRate: null,
      taxAmount,
      discountAmount,
      lineTotal: total,
    });
  }
  return lines;
}

export function parsePurchaseText(text: string, ocrUsed = false): ExtractedPurchaseInvoice {
  text = text.replace(/\0/g, "").replace(/[|¦]/g, "  ").trim();
  const bill = text.match(
    /\b(?:invoice|bill|inv\.?)[ \t]*(?:no\.?|number|#|:)[ \t:#-]*([a-z0-9][a-z0-9/._-]{0,79})/i,
  );
  const totals = text.match(/^[ \t]*total[ \t:]+([\d,.]+)(?:[ \t]+-?([\d,.]+)[ \t]+([\d,.]+))?/im);
  const cgst = labeledMoney(text, ["add[ :]*CGST[ \\t]+\\d+(?:\\.\\d+)?[ \\t]*%?"]);
  const sgst = labeledMoney(text, ["add[ :]*SGST[ \\t]+\\d+(?:\\.\\d+)?[ \\t]*%?"]);
  return {
    references: Object.fromEntries(
      Object.entries({
        "Due date": /\bdue\s*date[ \t:.#-]*(\d{1,4}[/.-]\d{1,2}[/.-]\d{2,4})/i,
        "Purchase order":
          /\b(?:purchase order|p\.?o\.?)[ \t]*(?:no\.?|number|reference)[ \t:.-]*([\w/-]*\d[\w/-]*)/i,
        "E-way bill": /\b(?:e-?way bill|EWB)[ \t]*(?:no\.?|number)?[ \t:.-]*(\d{12})\b/i,
        Vehicle: /\bvehicle[ \t]*(?:no\.?|number)?[ \t:.-]*([A-Z]{2}\s*\d{1,2}\s*[A-Z]{1,3}\s*\d{4})\b/i,
        Transporter: /\btransporter[ \t:.-]+([A-Z][^\r\n]{2,75})/i,
        Freight: /\bfreight[ \t:.-]+([\d,]+\.\d{1,2})/i,
      }).flatMap(([name, pattern]) => {
        const value = text.match(pattern)?.[1];
        return value ? [[name, value]] : [];
      }),
    ),
    rawText: text,
    ocrUsed,
    supplier: extractSupplierDetails(text),
    invoiceNumber: bill?.[1] ?? null,
    invoiceDate: invoiceDate(text),
    printedQuantity: /\b(?:HSN|total\s+qty)\b/i.test(text) ? quantity(totals?.[1]) : null,
    subtotal: labeledMoney(text, ["subtotal", "sub total", "taxable value"]) ?? money(totals?.[3]),
    taxTotal:
      labeledMoney(text, ["total tax", "tax total", "gst total"]) ??
      (cgst && sgst ? (Number(cgst) + Number(sgst)).toFixed(2) : null),
    discountTotal: labeledMoney(text, ["discount total", "total discount"]) ?? money(totals?.[2]),
    invoiceTotal: labeledMoney(text, ["grand total", "invoice total", "total amount", "amount payable"]),
    lines: parseLines(text),
  };
}

let reading = false;
export async function extractPurchaseInvoice(
  mime: string,
  buffer: Buffer,
): Promise<ExtractedPurchaseInvoice> {
  if (reading) throw new AppError("Another invoice is being read. Try again in a moment.", 429);
  reading = true;
  let worker: import("tesseract.js").Worker | undefined;
  async function scan(bytes: Buffer) {
    if (!worker) {
      const { createWorker, OEM, PSM } = await import("tesseract.js");
      const langPath = dirname(
        createRequire(import.meta.url).resolve("@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz"),
      );
      worker = await createWorker("eng", OEM.LSTM_ONLY, { langPath, cacheMethod: "none", gzip: true });
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, preserve_interword_spaces: "1" });
    }
    const prepared = await sharp(bytes, { limitInputPixels: 40000000 })
      .rotate()
      .resize({ width: 2300, height: 3200, fit: "inside" })
      .grayscale()
      .normalize()
      .sharpen()
      .png()
      .toBuffer();
    const result = await worker.recognize(prepared, { rotateAuto: true });
    return result.data.text;
  }
  try {
    if (mime !== "application/pdf") return parsePurchaseText(await scan(buffer), true);
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = getDocument({ data: new Uint8Array(buffer), useSystemFonts: true, maxImageSize: 40000000 });
    const pages: string[] = [];
    try {
      const pdf = await task.promise;
      if (pdf.numPages > 25)
        throw new AppError("This PDF has more than 25 pages. Attach it and enter the lines manually.");
      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n);
        const content = await page.getTextContent();
        const items = content.items
          .flatMap((item) =>
            "str" in item && item.str.trim()
              ? [
                  {
                    text: item.str.trim(),
                    x: item.transform[4]!,
                    y: item.transform[5]!,
                    width: item.width,
                  },
                ]
              : [],
          )
          .sort((a, b) => b.y - a.y);
        const groups: (typeof items)[] = [];
        for (const item of items) {
          const last = groups.at(-1);
          if (last && Math.abs(last[0]!.y - item.y) <= 2.5) last.push(item);
          else groups.push([item]);
        }
        let text = groups
          .map((line) =>
            line
              .sort((a, b) => a.x - b.x)
              .map(
                (item, i) =>
                  (i && item.x - line[i - 1]!.x - line[i - 1]!.width > 6 ? "    " : " ") + item.text,
              )
              .join("")
              .trim(),
          )
          .join("\n");
        if (text.length < 40 || (!parseLines(text).length && !/\b(?:qty|quantity|hsn)\b/i.test(text))) {
          const { createCanvas } = await import("@napi-rs/canvas");
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: Math.min(2300 / base.width, 3200 / base.height) });
          const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
          await page.render({
            canvas: canvas as never,
            canvasContext: canvas.getContext("2d") as never,
            viewport,
          }).promise;
          const scanned = await scan(canvas.toBuffer("image/png"));
          if (parseLines(scanned).length || scanned.trim().length > text.length) text = scanned;
        }
        pages.push(text);
        page.cleanup();
      }
    } finally {
      await task.destroy();
    }
    return parsePurchaseText(pages.join("\n"), !!worker);
  } finally {
    reading = false;
    await worker?.terminate();
  }
}
