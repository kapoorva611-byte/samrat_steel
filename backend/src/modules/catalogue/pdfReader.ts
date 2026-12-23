import sharp from "sharp";
import { createCanvas } from "@napi-rs/canvas";
import { getDocument, OPS, Util } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFPageProxy } from "pdfjs-dist";
import { layout, type Box, type Label, type Sample } from "./pdfLayout.js";
import { Scanner } from "./pdfScan.js";
import type { Proposal } from "./catalogueSheet.js";

export type PdfAsset = {
  rowKey: string;
  box: Box;
  body: Buffer;
  kind: "photo" | "sample" | "library";
  method: string;
  code?: string;
  name?: string;
  shortCode?: string;
  hex?: string;
};
export type PdfPage = {
  number: number;
  total: number;
  scanned: boolean;
  rows: { data: Proposal; rowKey: string; caution: string }[];
  assets: PdfAsset[];
};
export type PdfInput = { body: Buffer; skip: number[]; brand: string; category: string; only?: number[] };
type Embedded = { box: Box; body: Buffer };
const clamp = (x: number, max: number) => Math.max(0, Math.min(x, max));
export function cropBox(b: Box, width: number, height: number) {
  const left = clamp(Math.floor(b.x), width - 1),
    top = clamp(Math.floor(b.y), height - 1);
  return {
    left,
    top,
    width: Math.max(1, Math.min(Math.ceil(b.w), width - left)),
    height: Math.max(1, Math.min(Math.ceil(b.h), height - top)),
  };
}
async function embedded(
  page: PDFPageProxy,
  view: ReturnType<PDFPageProxy["getViewport"]>,
  lifestyle: boolean,
) {
  const items: Embedded[] = [];
  const { fnArray, argsArray } = await page.getOperatorList();
  let matrix = view.transform;
  const stack: (typeof matrix)[] = [];
  for (let i = 0; i < fnArray.length && items.length < 40; i++) {
    const op = fnArray[i],
      args = argsArray[i];
    if (op === OPS.save) stack.push(matrix);
    if (op === OPS.restore) matrix = stack.pop() ?? view.transform;
    if (op === OPS.transform) matrix = Util.transform(matrix, args);
    if (op !== OPS.paintImageXObject || Math.abs(matrix[1]!) > 1 || Math.abs(matrix[2]!) > 1) continue;
    const box = { x: matrix[4]!, y: matrix[5]! + matrix[3]!, w: matrix[0]!, h: -matrix[3]! };
    const area = (box.w * box.h) / (view.width * view.height);
    if (
      area < 0.022 ||
      (area > 0.985 && !lifestyle) ||
      box.w < view.width * 0.08 ||
      box.h < view.height * 0.13
    )
      continue;
    const obj = args[0].startsWith("g_") ? page.commonObjs : page.objs;
    if (!obj.has(args[0])) continue;
    const image = obj.get(args[0]);
    const channels = image?.kind === 2 ? 3 : image?.kind === 3 ? 4 : null;
    if (!channels || !image.data || image.width * image.height > 16000000) continue;
    const body = await sharp(Buffer.from(image.data), {
      raw: { width: image.width, height: image.height, channels },
    })
      .webp({ quality: 96 })
      .toBuffer();
    items.push({ body, box });
  }
  return items;
}
function overlap(a: Box, b: Box) {
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return (w * h) / Math.min(a.w * a.h, b.w * b.h);
}
async function render(page: PDFPageProxy) {
  const size = page.getViewport({ scale: 1 });
  const view = page.getViewport({ scale: Math.min(2600 / Math.max(size.width, size.height), 4) });
  const width = Math.ceil(view.width),
    height = Math.ceil(view.height);
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  await page.render({ canvas: canvas as never, canvasContext: ctx as never, viewport: view }).promise;
  const pixels = await sharp(Buffer.from(ctx.getImageData(0, 0, width, height).data), {
    raw: { width, height, channels: 4 },
  })
    .removeAlpha()
    .raw()
    .toBuffer();
  return { view, pixels, width, height };
}
const open = (body: Buffer) =>
  getDocument({ data: new Uint8Array(body), verbosity: 0, maxImageSize: 40000000, useSystemFonts: true });
export async function originalPage(body: Buffer, pageNumber: number) {
  const task = open(body);
  try {
    const doc = await task.promise;
    if (pageNumber < 1 || pageNumber > doc.numPages) throw new Error("Page out of range");
    const { pixels, width, height } = await render(await doc.getPage(pageNumber));
    return sharp(pixels, { raw: { width, height, channels: 3 } })
      .webp({ quality: 94 })
      .toBuffer();
  } finally {
    await task.destroy();
  }
}
async function readPage(page: PDFPageProxy, total: number, input: PdfInput, ocr: Scanner): Promise<PdfPage> {
  const { view, pixels, width, height } = await render(page);
  const lines: Label[] = [];
  for (const t of (await page.getTextContent()).items) {
    if (!("str" in t) || !t.str.trim()) continue;
    const [x, y] = view.convertToViewportPoint(t.transform[4], t.transform[5]);
    lines.push({
      x: x!,
      y: y!,
      w: t.width * view.scale,
      h: t.height * view.scale,
      text: t.str.trim().replace(/\s+/g, " "),
    });
  }
  const info = { brand: input.brand, category: input.category };
  let result = layout(lines, width, height, info);
  const scanned =
    !result.models.length &&
    !result.library.length &&
    lines.filter((l) => /[a-z]{3}/i.test(l.text)).length < 3;
  if (scanned) result = await ocr.scan(pixels, width, height, info);
  const rows: PdfPage["rows"] = [],
    assets: PdfAsset[] = [];
  const raw = { width, height, channels: 3 as const };
  const cut = (box: Box) => {
    const crop = cropBox(box, width, height);
    const buffer = Buffer.alloc(crop.width * crop.height * 3);
    for (let row = 0; row < crop.height; row++) {
      const start = ((row + crop.top) * width + crop.left) * 3;
      pixels.copy(buffer, row * crop.width * 3, start, start + crop.width * 3);
    }
    return sharp(buffer, { raw: { width: crop.width, height: crop.height, channels: 3 } })
      .webp(crop.width < 200 ? { lossless: true } : { quality: 95 })
      .toBuffer();
  };
  async function addSample(sample: Sample, rowKey: string) {
    const body = await cut(sample.box);
    const colour = await sharp(body).resize(10, 10).removeAlpha().raw().toBuffer();
    const rgb = [0, 1, 2].map((k) => colour.filter((_, i) => i % 3 === k).sort()[50]!);
    const hex = "#" + Buffer.from(rgb).toString("hex");
    assets.push({
      ...sample,
      body,
      hex,
      method: "Printed colour chip",
      kind: rowKey ? "sample" : "library",
      rowKey,
    });
  }
  for (const sample of result.library.slice(0, 300)) await addSample(sample, "");
  const images = result.models.length && !scanned ? await embedded(page, view, lines.length === 1) : [];
  for (const [index, m] of result.models.entries()) {
    const rowKey = "pdf-" + page.pageNumber + "-" + index;
    rows.push({ rowKey, data: m.data, caution: m.caution });
    for (const sample of m.samples.slice(0, 100)) await addSample(sample, rowKey);
    const candidates = images.filter(
      (img) =>
        (overlap(img.box, m.region) > 0.58 ||
          (result.models.length === 1 &&
            !m.samples.length &&
            img.box.w * img.box.h > width * height * 0.09)) &&
        (result.models.length === 1 || img.box.w * img.box.h < width * height * 0.29) &&
        !result.models.some((other) => other !== m && overlap(img.box, other.region) > 0.45),
    );
    if (candidates.length) {
      candidates.sort((a, b) => overlap(b.box, m.region) - overlap(a.box, m.region));
      for (const candidate of candidates.slice(0, 6))
        assets.push({ ...candidate, rowKey, kind: "photo", method: "Embedded photograph" });
    } else if (result.models.length === 1 || scanned || !m.caution.startsWith("Shared")) {
      assets.push({ rowKey, kind: "photo", body: await cut(m.region), box: m.region, method: "Page crop" });
    } else if (index === 0) {
      for (const img of images.slice(0, 6))
        assets.push({ ...img, rowKey: "", kind: "photo", method: "Shared page. Choose the model." });
    }
  }
  return { number: page.pageNumber, total, scanned, rows, assets };
}

// Wait for each page to be stored before rendering another. Keep the working set independent of page count.
export async function readPdf(
  input: PdfInput,
  accept: (page: PdfPage) => Promise<void>,
  fail: (page: number, total: number) => Promise<void>,
) {
  const task = open(input.body),
    ocr = new Scanner();
  try {
    const doc = await task.promise;
    if (doc.numPages > 1000) throw new Error("Split the PDF into files with up to 1000 pages");
    for (let n = 1; n <= doc.numPages; n++) {
      if (input.skip.includes(n) || (input.only && !input.only.includes(n))) continue;
      let data: PdfPage | undefined;
      try {
        const page = await doc.getPage(n);
        try {
          data = await readPage(page, doc.numPages, input, ocr);
        } finally {
          page.cleanup();
        }
      } catch (e) {
        console.warn("Could not read catalogue page", n, (e as Error).message);
        await fail(n, doc.numPages);
      }
      if (data) await accept(data);
      if (n % 10 === 0) await doc.cleanup();
    }
  } finally {
    await ocr.close();
    await task.destroy();
  }
}
