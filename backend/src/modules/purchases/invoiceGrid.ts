import sharp from "sharp";
import type { Block, Line, Worker } from "tesseract.js";
import type { ExtractedPurchaseLine } from "./purchaseImport.parser.js";

const allLines = (blocks: Block[] | null) =>
  (blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines));
const middle = ({ bbox }: { bbox: { y0: number; y1: number } }) => (bbox.y0 + bbox.y1) / 2;
const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
type Rule = { x: number; slope: number };

// Select the strongest continuous vertical rule between adjacent column headings.
// A small range of slopes allows for perspective when photographed by hand.
function rule(pixels: Buffer, w: number, top: number, length: number, left: number, right: number) {
  let best = 0;
  let found: Rule | undefined;
  const gap = Math.max(2, Math.round(w / 320));
  for (let x = Math.max(gap, Math.ceil(left)); x < Math.min(w - gap, right); x++) {
    for (let slope = -6; slope <= 6; slope++) {
      let score = 0;
      for (let dy = 0; dy < length; dy++) {
        const xx = x + Math.round((dy * slope) / 100);
        if (xx < gap || xx >= w - gap) continue;
        const i = (top + dy) * w + xx;
        score += Math.max(0, Math.min(pixels[i - gap]!, pixels[i + gap]!) - pixels[i]!);
      }
      if (score > best) {
        best = score;
        found = { x, slope: slope / 100 };
      }
    }
  }
  return best > length * 18 ? found : undefined;
}

export async function readInvoiceGrid(
  bytes: Buffer,
  worker: Worker,
  blocks: Block[] | null,
  pageWidth: number,
) {
  const lines = allLines(blocks);
  const head = lines.find((l) => /hsn/i.test(l.text) && /qty|quantity/i.test(l.text) && /rate/i.test(l.text));
  if (!head) return;
  const {
    data,
    info: { width: w, height: h },
  } = await sharp(bytes, { limitInputPixels: 40000000 })
    .rotate()
    .resize({ width: 1800, height: 2500, fit: "inside", withoutEnlargement: true })
    .removeAlpha()
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const scale = w / pageWidth;
  const centre = (re: RegExp) => {
    const word = head.words.find((word) => re.test(word.text));
    return word ? (scale * (word.bbox.x0 + word.bbox.x1)) / 2 : 0;
  };
  const desc = centre(/description|particular/i),
    hsn = centre(/hsn/i),
    qty = centre(/qty|quantity/i),
    rate = centre(/rate/i),
    discount = centre(/discount/i),
    taxable = centre(/taxable/i),
    gst = centre(/cgst|igst/i);
  if (!(
    desc &&
    desc < hsn &&
    hsn < qty &&
    qty < rate &&
    rate < discount &&
    discount < taxable &&
    taxable < gst
  ))
    return;
  const total = lines.find(
    (l) =>
      middle(l) > middle(head) &&
      l.words.some((word) => /^total[:.]?$/i.test(word.text) && word.bbox.x0 * scale < qty),
  );
  if (!total) return;
  const y = (l: Line) =>
    (median(
      l.words
        .filter((v) => /\d{2}/.test(v.text) && v.bbox.x0 * scale > hsn && v.bbox.x0 * scale < gst)
        .map(middle),
    ) || middle(l)) * scale;
  const rows = lines.filter(
    (l) =>
      y(l) > y(head) &&
      y(l) < y(total) &&
      l.words.filter(
        (word) => word.bbox.x1 * scale > hsn && word.bbox.x0 * scale < gst && /\d{2}/.test(word.text),
      ).length >= 2,
  );
  if (rows.length < 2 || rows.length > 250) return;
  const centres = [...rows, total].map(y);
  const pitch = median(centres.slice(1).map((v, i) => v - centres[i]!));
  if (pitch < 7 || pitch > w / 8) return;
  const top = Math.max(0, Math.round(centres[0]! - pitch * 0.58));
  const height = Math.min(h - top, Math.round(y(total) + pitch * 0.75) - top);
  if (height < 20) return;
  const border = (a: number, b: number) => rule(data, w, top, Math.min(height, Math.round(w * 0.182)), a, b);
  const left = border(desc, hsn),
    q = border(hsn, qty),
    r = border(qty, rate),
    percent = border(rate, rate + (discount - rate) * 0.5),
    d = percent && border(percent.x + w * 0.01, discount + w * 0.01),
    net = border(discount, taxable),
    end = border(taxable, gst);
  if (!left || !q || !r || !percent || !d || !net || !end) return;
  const nameStart = border(w * 0.055, desc);
  const unit = centre(/^uni/i);
  const qtyEnd = unit > qty && unit < r.x ? { ...r, x: Math.round(unit - (r.x - unit)) } : r;
  const at = (line: Rule, dy: number) => line.x + Math.round(dy * line.slope);
  // OCR entire columns in bounded passes. Map words back by vertical position,
  // never by array index, as an unreadable cell may disappear in any pass.
  async function column(a: Rule, b: Rule, numeric = true, margin = 1) {
    const W = b.x - a.x - 2 * margin;
    const values = centres.map(() => [] as string[]);
    if (W < 4 || W > w * 0.5) return values;
    const strip = Buffer.alloc(height * W, 255);
    for (let i = 0; i < height; i++) {
      const start = Math.max(0, at(a, i) + margin);
      const count = Math.min(W, at(b, i) - margin - start, w - start);
      if (count > 0) data.copy(strip, i * W, (top + i) * w + start, (top + i) * w + start + count);
    }
    for (const pass of numeric ? [0, 1, 2] : [0]) {
      const zoom = Math.min([5, 4, 6][pass]!, Math.floor(10000 / height), Math.floor(2400 / W));
      if (zoom < 1) break;
      let image = sharp(strip, { raw: { width: W, height, channels: 1 } })
        .resize(W * zoom)
        .grayscale()
        .normalize();
      if (pass === 1) image = image.sharpen().linear(1.7, -110);
      if (pass === 2) image = image.threshold(170);
      const result = await worker.recognize(await image.png().toBuffer(), {}, { blocks: true, text: true });
      for (const line of allLines(result.data.blocks)) {
        const cy = middle(line) / zoom + top;
        const index = centres.findIndex((v) => Math.abs(cy - v) < pitch * 0.46);
        const text = line.text.trim().replace(/\s+/g, numeric ? "" : " ");
        if (text && index >= 0) values[index]!.push(text);
      }
    }
    return values;
  }

  // Avoid the QR code and buyer block when re-reading a two-column bill header.
  let sellerText = "",
    billText = "";
  const due = lines
    .find((l) => y(l) < y(head) * 0.6 && /due\s*date/i.test(l.text))
    ?.words.find((w) => /^due$/i.test(w.text));
  if (due && due.bbox.x0 * scale > w * 0.3) {
    const x = due.bbox.x0 * scale,
      bottom = Math.round(middle(due) * scale + pitch * 0.55);
    async function crop(from: number, to: number, first: number, last: number) {
      const left = Math.max(0, Math.round(from)),
        top = Math.max(0, Math.round(first));
      const width = Math.min(w, Math.round(to)) - left,
        height = Math.min(h, Math.round(last)) - top;
      if (width < 40 || height < 20) return "";
      const buffer = await sharp(data, { raw: { width: w, height: h, channels: 1 } })
        .extract({ left, top, width, height })
        .resize(Math.min(width * 4, 2300))
        .greyscale()
        .normalize()
        .sharpen()
        .png()
        .toBuffer();
      return (await worker.recognize(buffer)).data.text;
    }
    sellerText = await crop(
      w * 0.035,
      x - pitch,
      bottom - 5 * pitch,
      Math.min(y(head) / 2, bottom + 7 * pitch),
    );
    billText = await crop(x - 1.7 * pitch, x + w * 0.218, bottom - 5.8 * pitch, bottom);
  }
  const { PSM } = await import("tesseract.js");
  const names = nameStart
    ? await column(nameStart, { ...left, x: Math.round(desc + (left.x - desc) * 0.45) }, false)
    : [];
  await worker.setParameters({
    user_defined_dpi: "300",
    tessedit_char_whitelist: "0123456789.,",
    preserve_interword_spaces: "0",
  });
  try {
    const pieces = await column(q, qtyEnd, true, 2);
    const prices = await column(r, percent);
    const discounts = await column(d, net);
    const amounts = await column(net, end);
    const cells = centres.map((cy, i) => {
      const line = rows[i] ?? total;
      const label = line.words
        .filter((w) => {
          const x = ((w.bbox.x0 + w.bbox.x1) * scale) / 2;
          return (
            x > (nameStart ? at(nameStart, cy - top) : 0) &&
            x < at(left, cy - top) &&
            !/^[|!;\\/,]+$/.test(w.text)
          );
        })
        .map((w) => w.text)
        .join(" ");
      return {
        rawText: line.text.trim().slice(0, 1500),
        name: label,
        alternatives: names[i] ?? [],
        qty: pieces[i]!,
        price: prices[i]!,
        discount: discounts[i]!,
        amount: amounts[i]!,
      };
    });
    // A pen tick over the first letter can spoil an otherwise legible name.
    // Retry a bounded number of weak, mostly uppercase labels without the
    // surrounding grid. Keep the original unless the readings nearly agree.
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.RAW_LINE,
      tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ ()/",
    });
    let retries = 0;
    for (const [i, row] of rows.entries()) {
      if (retries >= 12) break;
      const cell = cells[i]!;
      const first = row.words.find((word) => word.text === cell.name.split(" ")[0]);
      const last = row.words.findLast((word) => word.text === cell.name.split(" ").at(-1));
      if (!first || !last || first.confidence >= 50 || !/^([A-Za-z]+) [A-Z ()/]+$/.test(cell.name)) continue;
      const height = Math.round(pitch * 0.84);
      const top = Math.round(centres[i]!) - Math.ceil(height / 2);
      const left = Math.round(first.bbox.x0 * scale) - Math.round(pitch * 0.2);
      const width = Math.round(last.bbox.x1 * scale) + Math.round(pitch * 0.13) - left;
      if (
        left < 0 ||
        top < 0 ||
        left + width > w ||
        top + height > h ||
        width < 10 ||
        width > 400 ||
        height > 80
      )
        continue;
      retries++;
      const crop = await sharp(data, { raw: { width: w, height: h, channels: 1 } })
        .extract({ top, left, width, height })
        .resize(width * 6, height * (/[a-z]/.test(first.text) ? 6 : 8), { fit: "fill" })
        .normalize()
        .png()
        .toBuffer();
      const reading = (await worker.recognize(crop)).data.text.trim().replace(/\s+/g, " ");
      const original = cell.name.toUpperCase();
      if (reading.length === original.length && [...reading].filter((c, j) => c !== original[j]).length <= 1)
        cell.name = reading;
    }
    return { ...resolveGrid(cells), sellerText, billText };
  } finally {
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
      user_defined_dpi: "0",
      tessedit_char_whitelist: "",
      preserve_interword_spaces: "1",
    });
  }
}

type Cell = {
  rawText: string;
  name: string;
  alternatives: string[];
  qty: string[];
  price: string[];
  discount: string[];
  amount: string[];
};

function vote<T>(values: T[]) {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)!)[0] ?? null;
}

// All comparisons use integer paise. A missing currency point is a candidate,
// never grounds for accepting a price on its own.
function paise(values: string[]) {
  return values.flatMap((value) => {
    const m = value.match(/^(\d{1,10})(?:[.,](\d{1,2}))?$/);
    if (!m) return [];
    if (m[2]) return [Number(m[1]) * 100 + Number(m[2].padEnd(2, "0"))];
    return [Number(m[1]), Number(m[1]) * 100];
  });
}
function rupees(value: number | null) {
  return value === null ? null : (value / 100).toFixed(2);
}

function readPieces(values: string[], places: number) {
  const candidates = values.flatMap((s) => {
    if (!/^\d+(?:[.,]0+)?$/.test(s)) return [];
    if (!places && /^\d{4,}$/.test(s)) return [];
    const units = /[.,]/.test(s) ? Number(s.split(/[.,]/)[0]) : Number(s) / 10 ** places;
    return Number.isInteger(units) && units > 0 && units <= 2147483647 ? [units] : [];
  });
  return vote(candidates);
}

function rowPrice(cell: Cell, qty: number | null) {
  const rates = paise(cell.price).filter((v) => v > 0);
  const discounts = paise(cell.discount);
  const amounts = paise(cell.amount);
  const exact = new Map<number, { rate: number; discount: number; amount: number }>();
  if (qty)
    for (const amount of amounts)
      for (const discount of discounts) {
        const rate = (amount + discount) / qty;
        if (!Number.isSafeInteger(rate) || rate <= 0 || rate > 999999999999) continue;
        // With two independently printed amounts a single misread digit in the
        // rate can be recovered only when the whole bill also balances.
        const close = rates.some(
          (v) =>
            String(v).length === String(rate).length &&
            [...String(v)].filter((ch, i) => ch !== String(rate)[i]).length <= 1,
        );
        if (close) exact.set(rate, { rate, amount, discount });
      }
  const matched = [...exact.values()].filter((v) => rates.includes(v.rate));
  const explicit = matched.filter(
    (v) =>
      cell.discount.some((d) => /[.,]/.test(d) && paise([d]).includes(v.discount)) ||
      cell.amount.some((a) => /[.,]/.test(a) && paise([a]).includes(v.amount)),
  );
  const pair =
    explicit.length === 1
      ? explicit[0]
      : matched.length === 1
        ? matched[0]
        : exact.size === 1
          ? [...exact.values()][0]
          : undefined;
  const direct = vote(cell.price.filter((v) => /^\d+[.,]\d{2}$/.test(v)).flatMap((v) => paise([v])));
  const rate = pair?.rate ?? direct;
  return { rate, pair, confirmed: !!pair && rates.includes(pair.rate) };
}

export function resolveGrid(cells: Cell[]) {
  const total = cells.at(-1)!;
  const places =
    vote(
      cells.flatMap((c) =>
        c.qty.flatMap((v) => {
          const fraction = v.match(/^\d+[.,](0{1,3})$/)?.[1];
          return fraction ? [fraction.length] : [];
        }),
      ),
    ) ?? 0;
  const printedQuantity = readPieces(total.qty, places);
  const printed = (values: string[]) => vote(paise(values.filter((v) => /^\d+[.,]\d{2}$/.test(v))));
  const subtotal = printed(total.amount),
    discount = printed(total.discount);
  const items = cells.slice(0, -1).map((c) => {
    const qty = readPieces(c.qty, places);
    return { c, qty, ...rowPrice(c, qty) };
  });
  const units = items.reduce((sum, i) => sum + (i.qty ?? 0), 0);
  const gross = items.reduce((sum, i) => sum + (i.qty ?? 0) * (i.rate ?? 0), 0);
  const balanced =
    printedQuantity === units &&
    subtotal !== null &&
    discount !== null &&
    items.every((i) => i.qty && i.rate) &&
    Number.isSafeInteger(gross) &&
    gross === subtotal + discount;

  const lines = items.map(({ c, qty, rate, pair, confirmed }, index): ExtractedPurchaseLine => {
    const name = c.name.replace(/^[^A-Za-z0-9]+/, "").trim();
    const longer = c.alternatives
      .map((v) => v.replace(/^[^A-Za-z0-9]+/, ""))
      .find((v) => v.endsWith(name) && v.length - name.length <= 4);
    const safe = balanced || confirmed;
    // A merged identifier or a missing decimal must not become a quantity
    // just because the line resembles a number.
    const uncertainQty = !safe && c.qty.every((v) => !/[.,]/.test(v)) && c.qty.some((v) => v.length >= 4);
    return {
      rowNumber: index + 1,
      rawText: c.rawText,
      description: (longer || name).slice(0, 500) || null,
      supplierProductCode: null,
      quantity: uncertainQty ? null : qty,
      unitCost: safe ? rupees(rate) : null,
      discountAmount: safe && pair ? rupees(pair.discount) : null,
      lineSubtotal: safe && pair ? rupees(pair.amount) : null,
      lineTotal: null,
      taxRate: null,
      taxAmount: null,
    };
  });
  return { lines, printedQuantity, subtotal: rupees(subtotal), discountTotal: rupees(discount) };
}
