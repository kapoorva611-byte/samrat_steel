import path from "node:path";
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
  lines: ExtractedPurchaseLine[];
  ocrUsed: boolean;
};

function money(value: string | undefined): string | null {
  if (!value) return null;
  const normalized = value.replace(/[₹$€£,\s]/g, "").replace(/[Oo]/g, "0");
  const match = normalized.match(/^-?\d+(?:\.\d{1,2})?/);
  if (!match) return null;
  const amount = Number(match[0]);
  return Number.isFinite(amount) ? amount.toFixed(2) : null;
}

function labeledMoney(text: string, labels: string[]) {
  const label = labels.join("|");
  const match = text.match(new RegExp(`(?:${label})\\s*(?:amount)?\\s*[:#-]?\\s*(?:INR|Rs\\.?|₹)?\\s*([\\d,]+(?:\\.\\d{1,2})?)`, "i"));
  return money(match?.[1]);
}

function invoiceDate(text: string) {
  const raw = text.match(/(?:invoice\s*date|date)\s*[:#-]?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2})/i)?.[1];
  if (!raw) return null;
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const parts = raw.split(/[/-]/).map(Number);
  if (parts.length !== 3) return null;
  let [a, b, c] = parts as [number, number, number];
  if (c < 100) c += c < 50 ? 2000 : 1900;
  // Indian supplier invoices commonly print DD/MM/YYYY. Keep ambiguous values unparsed.
  if (a > 12) return `${c}-${String(b).padStart(2, "0")}-${String(a).padStart(2, "0")}`;
  if (b > 12) return `${c}-${String(a).padStart(2, "0")}-${String(b).padStart(2, "0")}`;
  return null;
}

function parseLines(text: string): ExtractedPurchaseLine[] {
  const lines = text.split(/\r?\n/).map((line) => line.trimEnd());
  const headers = /description|particular|product|item/i;
  const headerIndex = lines.findIndex((line) => {
    const values = line.trim().split(/\s{2,}/).map((value) => value.toLowerCase());
    return values.some((value) => headers.test(value)) && values.some((value) => /qty|quantity/.test(value)) && values.some((value) => /rate|price|amount|total/.test(value));
  });
  if (headerIndex < 0) return [];
  const header = lines[headerIndex]!.trim().split(/\s{2,}/).map((value) => value.toLowerCase());
  const index = (pattern: RegExp) => header.findIndex((value) => pattern.test(value));
  const descriptionIndex = index(/description|particular|product|item/);
  const codeIndex = index(/sku|item\s*code|product\s*code|code/);
  const quantityIndex = index(/qty|quantity/);
  const rateIndex = index(/rate|unit\s*price|price/);
  const amountIndex = index(/amount|line\s*total|total/);
  const taxIndex = index(/^tax$|tax\s*amount|gst/);
  const taxRateIndex = index(/tax\s*%|gst\s*%|rate\s*%/);
  const result: ExtractedPurchaseLine[] = [];
  for (let cursor = headerIndex + 1; cursor < lines.length; cursor++) {
    const rawText = lines[cursor]!.trim();
    if (!rawText) continue;
    if (/^(sub.?total|grand total|invoice total|total amount|tax total|amount payable)\b/i.test(rawText)) break;
    const cells = rawText.split(/\s{2,}/).map((value) => value.trim()).filter(Boolean);
    if (cells.length < 2) continue;
    const quantityRaw = quantityIndex >= 0 ? cells[quantityIndex] : undefined;
    const quantityNumber = quantityRaw ? Number(quantityRaw.replace(/,/g, "")) : NaN;
    const quantity = Number.isSafeInteger(quantityNumber) && quantityNumber > 0 ? quantityNumber : null;
    const code = codeIndex >= 0 ? cells[codeIndex] ?? null : null;
    const description = descriptionIndex >= 0 ? cells[descriptionIndex] ?? null : cells[0] ?? null;
    const unitCost = rateIndex >= 0 ? money(cells[rateIndex]) : null;
    const total = amountIndex >= 0 ? money(cells[amountIndex]) : null;
    const taxAmount = taxIndex >= 0 ? money(cells[taxIndex]) : null;
    const taxRate = taxRateIndex >= 0 ? money(cells[taxRateIndex]) : null;
    if (!description && !code) continue;
    result.push({ rowNumber: result.length + 1, rawText, description, supplierProductCode: code, quantity, unitCost, lineSubtotal: unitCost && quantity ? (Number(unitCost) * quantity).toFixed(2) : total, taxRate, taxAmount, discountAmount: null, lineTotal: total });
  }
  return result;
}

export async function extractPurchaseInvoice(fileName: string, buffer: Buffer): Promise<ExtractedPurchaseInvoice> {
  const extension = path.extname(fileName).toLowerCase();
  const validImage = [".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff"].includes(extension);
  if (extension !== ".pdf" && !validImage) throw new AppError("Upload a PDF, JPG, PNG, WebP or TIFF invoice");
  const { createWorker } = await import("tesseract.js");
  let text = "";
  let ocrUsed = false;
  const worker = await createWorker("eng");
  try {
    if (extension === ".pdf") {
      const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const canvasApi = await import("@napi-rs/canvas");
      const pdf = await getDocument({ data: new Uint8Array(buffer), useSystemFonts: true }).promise;
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
        const page = await pdf.getPage(pageNumber);
        const content = await page.getTextContent();
        const positioned = content.items.flatMap((item) => "str" in item && item.str.trim() ? [{ text: item.str.trim(), x: item.transform[4], y: item.transform[5], width: item.width }] : []);
        const lineGroups = new Map<number, typeof positioned>();
        for (const item of positioned) {
          const y = Math.round(item.y / 3) * 3;
          lineGroups.set(y, [...(lineGroups.get(y) ?? []), item]);
        }
        let pageText = [...lineGroups.values()].map((line) => line.sort((a, b) => a.x - b.x).reduce((acc, item, index, sorted) => {
          if (index === 0) return item.text;
          const previous = sorted[index - 1]!;
          const gap = item.x - (previous.x + previous.width);
          return `${acc}${gap > 18 ? "    " : " "}${item.text}`;
        }, "")).join("\n").trim();
        if (pageText.length < 80) {
          const viewport = page.getViewport({ scale: 1.5 });
          const canvas = canvasApi.createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
          await page.render({ canvas: canvas as never, canvasContext: canvas.getContext("2d") as never, viewport }).promise;
          const result = await worker.recognize(canvas.toBuffer("image/png"));
          if (result.data.text.trim().length > pageText.length) pageText = result.data.text.trim();
          ocrUsed = true;
        }
        text += `\n${pageText}`;
      }
    } else {
      const image = await sharp(buffer, { limitInputPixels: 80_000_000 }).png().toBuffer();
      text = (await worker.recognize(image)).data.text;
      ocrUsed = true;
    }
  } finally {
    await worker.terminate();
  }
  if (!text.trim()) throw new AppError("No text could be read from this invoice. Enter invoice details manually.");
  const invoiceNumber = text.match(/(?:invoice|bill)\s*(?:no\.?|number|#)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9/-]{1,39})/i)?.[1] ?? null;
  return {
    rawText: text,
    invoiceNumber,
    invoiceDate: invoiceDate(text),
    subtotal: labeledMoney(text, ["subtotal", "sub total", "taxable value"]),
    taxTotal: labeledMoney(text, ["total tax", "tax total", "gst total", "cgst.*?sgst"]),
    discountTotal: labeledMoney(text, ["discount total", "total discount"]),
    invoiceTotal: labeledMoney(text, ["grand total", "invoice total", "total amount", "amount payable"]),
    lines: parseLines(text),
    ocrUsed,
  };
}
