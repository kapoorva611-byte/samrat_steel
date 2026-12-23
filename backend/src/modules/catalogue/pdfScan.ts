import { createRequire } from "node:module";
import { dirname } from "node:path";
import { createWorker, OEM, PSM } from "tesseract.js";
import sharp from "sharp";
import { layout, type Box, type Label, type Layout } from "./pdfLayout.js";

// Locate repeated, saturated title tabs in a flattened sheet. Never turn the colour of a photo into a variant.
function tabs(rgb: Buffer, width: number, height: number) {
  const group = new Uint8Array(width * height);
  for (let i = 0; i < group.length; i++) {
    const r = rgb[3 * i]!,
      g = rgb[3 * i + 1]!,
      b = rgb[3 * i + 2]!;
    const bright = Math.max(r, g, b);
    if (bright > 116 && bright - Math.min(r, g, b) > 104) group[i] = bright === r ? 1 : bright === b ? 2 : 3;
  }
  const stack = new Int32Array(width * height);
  const boxes: Box[] = [];
  for (let i = 0; i < group.length; i++) {
    const colour = group[i];
    if (!colour) continue;
    group[i] = 0;
    stack[0] = i;
    let count = 0,
      n = 1,
      l = width,
      t = height,
      r = 0,
      b = 0;
    while (n) {
      const j = stack[--n]!,
        x = j % width,
        y = Math.floor(j / width);
      count++;
      l = Math.min(x, l);
      r = Math.max(x, r);
      t = Math.min(y, t);
      b = Math.max(y, b);
      for (const other of [j - width, j + width, x ? j - 1 : -1, x < width - 1 ? j + 1 : -1]) {
        if (group[other] === colour) {
          group[other] = 0;
          stack[n++] = other;
        }
      }
    }
    const w = r + 1 - l,
      h = b + 1 - t;
    if (
      w > width * 0.024 &&
      w < width * 0.28 &&
      h > height * 0.016 &&
      h < height * 0.09 &&
      w / h > 1.27 &&
      w / h < 9 &&
      count > w * h * 0.61
    )
      boxes.push({ x: l, y: t, w, h });
  }
  return boxes.filter((a) =>
    boxes.some(
      (b) =>
        a !== b && (Math.abs(a.x + a.w - b.x - b.w) < width * 0.009 || Math.abs(a.y - b.y) < height * 0.012),
    ),
  );
}

export class Scanner {
  private worker?: Awaited<ReturnType<typeof createWorker>>;
  async close() {
    await this.worker?.terminate();
  }
  async scan(
    image: Buffer,
    width: number,
    height: number,
    info: { brand: string; category: string },
  ): Promise<Layout> {
    const langPath = dirname(
      createRequire(import.meta.url).resolve("@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz"),
    );
    this.worker ??= await createWorker("eng", OEM.LSTM_ONLY, { langPath, cacheMethod: "none", gzip: true });
    const boxes = tabs(image, width, height);
    const raw = { width, height, channels: 3 as const };
    if (boxes.length >= 2 && boxes.length <= 80) {
      const models: Layout["models"] = [];
      await this.worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, user_defined_dpi: "150" });
      for (const box of boxes) {
        const { x, y, w, h } = box;
        const inverted = await sharp(image, { raw })
          .extract({ left: x, top: y, width: w, height: h })
          .resize({ height: 115, width: 600, fit: "inside" })
          .greyscale()
          .negate()
          .normalise()
          .threshold(180)
          .png()
          .toBuffer();
        const label = await sharp(inverted)
          .extend({ top: 12, bottom: 12, right: 12, left: 12, background: "white" })
          .png()
          .toBuffer();
        const result = (await this.worker.recognize(label)).data;
        const name = result.text
          .replace(/[^A-Za-z0-9&()./ -]+/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        if (!/[a-z]{2}/i.test(name) || name.length > 70) continue;
        const right = x + w;
        const aligned = boxes.filter((b) => Math.abs(b.y - y) < height * 0.035 && b.x + b.w < x);
        const boundaries = boxes.filter(
          (b) =>
            b.y < y &&
            b.x + b.w <= x &&
            boxes.some((k) => k !== b && Math.abs(k.x + k.w - b.x - b.w) < width * 0.008),
        );
        const spine =
          x > width / 2 && boxes.some((b) => Math.abs(b.x + b.w - width / 2) < width * 0.008) ? width / 2 : 0;
        const left = Math.max(spine, ...[...aligned, ...boundaries].map((b) => b.x + b.w));
        const bottom = Math.min(
          height,
          ...boxes
            .filter(
              (b) =>
                b.y > y + h &&
                b.x + b.w > left + width * 0.025 &&
                b.x + b.w < right + width * 0.145 &&
                b.x < right + (right - left < width * 0.23 ? width * 0.095 : 0),
            )
            .map((b) => b.y),
        );
        const cell = right - left,
          tall = bottom - y;
        if (cell < width * 0.065 || tall < height * 0.08) continue;
        const region = {
          x: left + cell * 0.008,
          y: y + h,
          w: cell * (cell > width * 0.35 ? 0.98 : cell < width * 0.19 ? 0.87 : 0.765),
          h: tall * (tall > height * 0.81 ? 0.605 : 1) - h - 2,
        };
        models.push({
          data: { ...info, name, specifications: [], variants: [{}] },
          region,
          samples: [],
          caution: "Scanned label. Check spelling and photo.",
        });
      }
      if (models.length) return { models, library: [] };
    }
    await this.worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    const ocr = await this.worker.recognize(
      await sharp(image, { raw }).greyscale().normalize().png().toBuffer(),
      {},
      { blocks: true },
    );
    const lines: Label[] = [];
    for (const block of ocr.data.blocks ?? [])
      for (const paragraph of block.paragraphs)
        for (const line of paragraph.lines) {
          const { x0, y0, x1, y1 } = line.bbox;
          lines.push({ text: line.text.trim(), x: x0, y: y1, w: x1 - x0, h: y1 - y0 });
        }
    const result = layout(lines, width, height, info);
    for (const m of result.models) m.caution = "Scanned page. Check spelling and options.";
    return result;
  }
}
