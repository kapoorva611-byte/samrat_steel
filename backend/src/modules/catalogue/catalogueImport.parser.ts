import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import { AppError } from "../../errors.js";
import * as XLSX from "xlsx";

export type TabularRow = { rowNumber: number; values: Record<string, string> };

function parseDelimited(text: string, delimiter = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const source = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === delimiter) { row.push(field); field = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
    } else field += char;
  }
  row.push(field);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

function rowsToObjects(rows: string[][], firstRowNumber = 1): TabularRow[] {
  if (rows.length < 2) throw new AppError("The file needs a header row and at least one product row");
  const headers = rows[0]!.map((value) => value.trim());
  if (headers.every((header) => !header)) throw new AppError("No column headers were found");
  return rows.slice(1).map((values, index) => ({
    rowNumber: firstRowNumber + index + 1,
    values: Object.fromEntries(headers.map((header, column) => [header, (values[column] ?? "").trim()])),
  })).filter((row) => Object.values(row.values).some(Boolean));
}

function xmlDecode(value: string) {
  return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (entity, name: string) => {
    if (name === "amp") return "&";
    if (name === "lt") return "<";
    if (name === "gt") return ">";
    if (name === "quot") return '"';
    if (name === "apos") return "'";
    const code = name.startsWith("#x") ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
    return Number.isFinite(code) ? String.fromCodePoint(code) : entity;
  });
}

function zipEntries(buffer: Buffer) {
  const min = Math.max(0, buffer.length - 65557);
  let end = -1;
  for (let i = buffer.length - 22; i >= min; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new AppError("The Excel file is not a valid XLSX archive");
  const count = buffer.readUInt16LE(end + 10);
  const centralOffset = buffer.readUInt32LE(end + 16);
  const files = new Map<string, Buffer>();
  let offset = centralOffset;
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new AppError("The Excel archive is damaged");
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
    offset += 46 + nameLength + extraLength + commentLength;
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new AppError("The Excel archive is damaged");
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = buffer.subarray(start, start + compressedSize);
    let data: Buffer;
    if (method === 0) data = compressed;
    else if (method === 8) data = inflateRawSync(compressed, { maxOutputLength: 80 * 1024 * 1024 });
    else continue;
    total += data.length;
    if (total > 80 * 1024 * 1024) throw new AppError("The uncompressed Excel workbook is too large");
    files.set(name, data);
  }
  return files;
}

function parseXlsx(buffer: Buffer): TabularRow[] {
  const files = zipEntries(buffer);
  const workbook = files.get("xl/workbook.xml")?.toString("utf8");
  const rels = files.get("xl/_rels/workbook.xml.rels")?.toString("utf8");
  if (!workbook || !rels) throw new AppError("The XLSX workbook metadata is missing");
  const firstSheet = workbook.match(/<sheet\b[^>]*\br:id="([^"]+)"/);
  if (!firstSheet) throw new AppError("The first worksheet was not found");
  const relation = [...rels.matchAll(/<Relationship\b([^>]+)\/?\s*>/g)].find((match) => new RegExp(`\\bId="${firstSheet[1]}"`).test(match[1]!));
  const target = relation?.[1]?.match(/\bTarget="([^"]+)"/)?.[1];
  if (!target) throw new AppError("The first worksheet location is missing");
  const sheetPath = target.startsWith("/") ? target.slice(1) : path.posix.normalize(path.posix.join("xl", target));
  const sheet = files.get(sheetPath)?.toString("utf8");
  if (!sheet) throw new AppError("The first worksheet could not be read");
  const shared = (files.get("xl/sharedStrings.xml")?.toString("utf8").match(/<si\b[^>]*>([\s\S]*?)<\/si>/g) ?? []).map((item) =>
    [...item.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((match) => xmlDecode(match[1]!)).join("")
  );
  const cellRows: string[][] = [];
  for (const rowMatch of sheet.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const rowNumber = Number(rowMatch[1]!.match(/\br="(\d+)"/)?.[1] ?? cellRows.length + 1);
    const values: string[] = [];
    for (const cell of rowMatch[2]!.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const reference = cell[1]!.match(/\br="([A-Z]+)\d+"/)?.[1];
      if (!reference) continue;
      let column = 0;
      for (const char of reference) column = column * 26 + char.charCodeAt(0) - 64;
      const kind = cell[1]!.match(/\bt="([^"]+)"/)?.[1];
      const value = cell[2]!.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      const inline = [...cell[2]!.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((match) => xmlDecode(match[1]!)).join("");
      values[column - 1] = kind === "s" ? shared[Number(value)] ?? "" : kind === "inlineStr" ? inline : xmlDecode(value ?? "");
    }
    cellRows[rowNumber - 1] = values;
  }
  return rowsToObjects(cellRows.filter((row): row is string[] => row !== undefined));
}

async function parsePdf(buffer: Buffer): Promise<TabularRow[]> {
  if (buffer.subarray(0, 4).toString("ascii") !== "%PDF") throw new AppError("The uploaded file is not a valid PDF");
  const directory = await mkdtemp(path.join(tmpdir(), "samrat-catalogue-"));
  const filePath = path.join(directory, "catalogue.pdf");
  try {
    await writeFile(filePath, buffer);
    const text = await new Promise<string>((resolve, reject) => {
      const executable = process.env.PDFTOTEXT_PATH || "pdftotext";
      const child = spawn(executable, ["-layout", "-enc", "UTF-8", filePath, "-"], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      let size = 0;
      child.stdout.on("data", (chunk: Buffer) => { size += chunk.length; if (size > 40 * 1024 * 1024) child.kill(); else stdout.push(chunk); });
      child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
      child.on("error", () => reject(new AppError("PDF text extraction requires pdftotext to be installed and on PATH")));
      child.on("close", (code) => code === 0 ? resolve(Buffer.concat(stdout).toString("utf8")) : reject(new AppError(`PDF text extraction failed: ${Buffer.concat(stderr).toString("utf8").slice(0, 400)}`)));
    });
    return parsePdfTable(text);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function parsePdfTable(text: string): TabularRow[] {
  const lines = text.split(/\r?\n/);
  const aliases = /manufacturer|brand|product|model|category|series|sku|colour|color|dimension|price|size|material/i;
  const headerIndex = lines.findIndex((line) => {
    const cells = line.trim().split(/\s{2,}/).filter(Boolean);
    return cells.length >= 2 && cells.some((cell) => /product|model|name/i.test(cell)) && cells.some((cell) => aliases.test(cell));
  });
  if (headerIndex < 0) throw new AppError("This PDF has no detectable text table header. Scanned PDFs and OCR are not supported yet");
  const headers = lines[headerIndex]!.trim().split(/\s{2,}/).filter(Boolean);
  const rows: string[][] = [headers];
  for (let index = headerIndex + 1; index < lines.length; index++) {
    const line = lines[index]!;
    if (!line.trim()) continue;
    if (line.trim().split(/\s{2,}/).length === headers.length) rows.push(line.trim().split(/\s{2,}/));
  }
  return rowsToObjects(rows, headerIndex + 1);
}

function parsePdfProductPage(text: string, pageNo: number): TabularRow[] {
  const lines = text.split(/\r?\n/).map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
  const noise = /^(?:cmyk|new|launch|available colours?|available colors?|contents?|index|page \d+)$/i;
  const detail = /^(?:[\u203a>\u2022*-]\s*|(?:w|width)\s*[-:]?\s*\d|(?:h|height)\s*[-:]?\s*\d|(?:d|depth)\s*[-:]?\s*\d|mattress\b|dimensions?\b|available colours?\b|available colors?\b)/i;
  const validTitle = (line: string) => line.length >= 3 && line.length <= 100 && !noise.test(line) && !detail.test(line) && /[a-z]{2}/i.test(line);
  const starts = lines.flatMap((line, index) => validTitle(line) && detail.test(lines[index + 1] ?? "") ? [index] : []);
  if (starts.length === 0) {
    const titleIndex = lines.findIndex((line) => validTitle(line) && line.split(" ").length <= 8 && (line === line.toUpperCase() || /^[A-Z][\w-]*(?:\s+[A-Z][\w-]*){0,7}$/.test(line)));
    if (titleIndex >= 0) starts.push(titleIndex);
  }

  return starts.map((start, index) => {
    const end = starts[index + 1] ?? lines.length;
    const name = lines[start]!;
    const description = lines.slice(start + 1, end).filter((line) => !noise.test(line)).join("\n");
    return {
      rowNumber: (pageNo - 1) * 10000 + index + 1,
      values: { "Product Name": name, ...(description ? { Description: description } : {}) },
    };
  });
}

export async function parseCatalogueFile(fileName: string, buffer: Buffer): Promise<TabularRow[]> {
  const extension = path.extname(fileName).toLowerCase();
  if (extension === ".csv") {
    const text = buffer.toString("utf8");
    const first = text.split(/\r?\n/, 1)[0] ?? "";
    const delimiter = [",", "\t", ";"].sort((a, b) => first.split(b).length - first.split(a).length)[0]!;
    return rowsToObjects(parseDelimited(text, delimiter));
  }
  if (extension === ".xlsx") return parseXlsx(buffer);
  if (extension === ".xls") {
    const workbook = XLSX.read(buffer, { type: "buffer", cellDates: false });
    const sheet = workbook.Sheets[workbook.SheetNames[0]!];
    if (!sheet) throw new AppError("The Excel workbook has no worksheets");
    const values = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "", raw: false });
    return values.map((row, index) => ({ rowNumber: index + 2, values: Object.fromEntries(Object.entries(row).map(([key, value]) => [key, String(value)])) }));
  }
  if (extension === ".pdf") return parsePdf(buffer);
  throw new AppError("Upload a CSV, XLS, XLSX, or PDF file");
}

export type CatalogueExtractedImage = { buffer: Buffer; sourceName: string; mimeType: string; sheet?: string; cell?: string; page?: number; metadata: Record<string, unknown>; nearbyText?: string };
export type DetailedCatalogueParse = { rows: TabularRow[]; images: CatalogueExtractedImage[] };

export async function parseCatalogueFileDetailed(fileName: string, buffer: Buffer): Promise<DetailedCatalogueParse> {
  const extension = path.extname(fileName).toLowerCase();
  if (extension === ".xlsx") {
    const rows = parseXlsx(buffer);
    const images: CatalogueExtractedImage[] = [];
    const files = zipEntries(buffer);
    const workbookXml = files.get("xl/workbook.xml")?.toString("utf8") ?? "";
    const workbookRels = files.get("xl/_rels/workbook.xml.rels")?.toString("utf8") ?? "";
    const sheet = workbookXml.match(/<sheet\b[^>]*\bname="([^"]+)"[^>]*\br:id="([^"]+)"/);
    const sheetRel = [...workbookRels.matchAll(/<Relationship\b([^>]+)\/?\s*>/g)].find((match) => new RegExp(`\\bId="${sheet?.[2]}"`).test(match[1]!))?.[1];
    const sheetTarget = sheetRel?.match(/\bTarget="([^"]+)"/)?.[1];
    if (sheetTarget) {
      const sheetPath = sheetTarget.startsWith("/") ? sheetTarget.slice(1) : path.posix.normalize(path.posix.join("xl", sheetTarget));
      const sheetRelsPath = path.posix.join(path.posix.dirname(sheetPath), "_rels", `${path.posix.basename(sheetPath)}.rels`);
      const sheetRels = files.get(sheetRelsPath)?.toString("utf8") ?? "";
      const drawingRel = [...sheetRels.matchAll(/<Relationship\b([^>]+)\/?\s*>/g)].find((match) => /\/drawing\b/.test(match[1]!));
      const drawingTarget = drawingRel?.[1]?.match(/\bTarget="([^"]+)"/)?.[1];
      if (drawingTarget) {
        const drawingPath = path.posix.normalize(path.posix.join(path.posix.dirname(sheetPath), drawingTarget));
        const drawingXml = files.get(drawingPath)?.toString("utf8") ?? "";
        const drawingRelsPath = path.posix.join(path.posix.dirname(drawingPath), "_rels", `${path.posix.basename(drawingPath)}.rels`);
        const drawingRels = files.get(drawingRelsPath)?.toString("utf8") ?? "";
        const relations = new Map([...drawingRels.matchAll(/<Relationship\b([^>]+)\/?\s*>/g)].map((match) => [match[1]!.match(/\bId="([^"]+)"/)?.[1] ?? "", match[1]!.match(/\bTarget="([^"]+)"/)?.[1] ?? ""]));
        for (const anchor of drawingXml.matchAll(/<(?:xdr:)?(?:twoCellAnchor|oneCellAnchor)\b[^>]*>([\s\S]*?)<\/(?:xdr:)?(?:twoCellAnchor|oneCellAnchor)>/g)) {
          const anchorText = anchor[1]!;
          const relId = anchorText.match(/<(?:a:)?blip\b[^>]*\br:embed="([^"]+)"/)?.[1];
          const target = relId ? relations.get(relId) : undefined;
          const from = anchorText.match(/<(?:xdr:)?from>([\s\S]*?)<\/(?:xdr:)?from>/)?.[1] ?? "";
          const row = Number(from.match(/<(?:xdr:)?row>(\d+)</)?.[1] ?? 0);
          const col = Number(from.match(/<(?:xdr:)?col>(\d+)</)?.[1] ?? 0);
          if (!target) continue;
          const mediaPath = path.posix.normalize(path.posix.join(path.posix.dirname(drawingPath), target));
          const media = files.get(mediaPath);
          if (!media) continue;
          const mediaExtension = path.posix.extname(mediaPath).slice(1).toLowerCase();
          const sourceRow = rows.find((item) => Math.abs(item.rowNumber - (row + 1)) <= 2);
          images.push({ buffer: media, sourceName: path.posix.basename(mediaPath), mimeType: mediaExtension === "jpg" ? "image/jpeg" : `image/${mediaExtension}`, ...(sheet?.[1] ? { sheet: sheet[1] } : {}), cell: `${col + 1},${row + 1}`, nearbyText: sourceRow ? Object.values(sourceRow.values).join(" ") : "", metadata: { workbookSheet: sheet?.[1], anchor: { column: col + 1, row: row + 1 }, drawingRelation: relId, mediaPath } });
        }
      }
    }
    if (!rows.length) throw new AppError("The workbook needs a header row and product rows");
    return { rows, images };
  }
  if (extension === ".xls") return { rows: await parseCatalogueFile(fileName, buffer), images: [] };
  if (extension !== ".pdf") return { rows: await parseCatalogueFile(fileName, buffer), images: [] };
  if (buffer.subarray(0, 4).toString("ascii") !== "%PDF") throw new AppError("The uploaded file is not a valid PDF");
  const [{ getDocument, OPS }, { createCanvas }, { createWorker }] = await Promise.all([
    import("pdfjs-dist/legacy/build/pdf.mjs"), import("@napi-rs/canvas"), import("tesseract.js"),
  ]);
  const document = await getDocument({ data: new Uint8Array(buffer), useSystemFonts: true }).promise;
  const rows: TabularRow[] = [];
  const images: CatalogueExtractedImage[] = [];
  let worker: Awaited<ReturnType<typeof createWorker>> | undefined;
  try {
    for (let pageNo = 1; pageNo <= document.numPages; pageNo++) {
      const page = await document.getPage(pageNo);
      const content = await page.getTextContent();
      let previousY: number | undefined;
      let text = content.items.map((item) => {
        if (!("str" in item)) return "";
        const y = item.transform[5];
        const newLine = item.hasEOL || (previousY !== undefined && Math.abs(y - previousY) > 2);
        previousY = y;
        return `${newLine ? "\n" : " "}${item.str}`;
      }).join("").trim();
      const viewport = page.getViewport({ scale: 1.5 });
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      const context = canvas.getContext("2d");
      await page.render({ canvas: canvas as never, canvasContext: context as never, viewport }).promise;
      const rendered = canvas.toBuffer("image/png");
      let ocrUsed = false;
      let ocrUnavailable = false;
      if (text.length < 80) {
        try {
          worker ??= await createWorker("eng");
          const ocrText = (await worker.recognize(rendered)).data.text.trim();
          ocrUsed = true;
          if (ocrText.length > text.length) text = ocrText;
        } catch {
          // Keep the page capture and any PDF text for review when the OCR
          // language data cannot be loaded in this environment.
          ocrUnavailable = true;
        }
      }
      let embedded = 0;
      const operators = await page.getOperatorList();
      for (let op = 0; op < operators.fnArray.length; op++) {
        const operation = operators.fnArray[op];
        if (operation !== OPS.paintImageXObject && operation !== OPS.paintInlineImageXObject) continue;
        const idOrImage = operators.argsArray[op]?.[0] as string | { width?: number; height?: number; data?: Uint8Array } | undefined;
        let imageObject: { width?: number; height?: number; data?: Uint8Array } | undefined;
        if (typeof idOrImage === "string") {
          try { imageObject = (page.objs as unknown as { get(id: string): typeof imageObject }).get(idOrImage); } catch { imageObject = undefined; }
        } else imageObject = idOrImage;
        const width = imageObject?.width ?? 0, height = imageObject?.height ?? 0, pixels = imageObject?.data;
        if (!pixels || width < 1 || height < 1 || pixels.length !== width * height * 4) continue;
        const embeddedCanvas = createCanvas(width, height);
        const embeddedContext = embeddedCanvas.getContext("2d");
        const imageData = embeddedContext.createImageData(width, height);
        imageData.data.set(pixels);
        embeddedContext.putImageData(imageData, 0, 0);
        embedded++;
        images.push({ buffer: embeddedCanvas.toBuffer("image/png"), sourceName: `${path.basename(fileName)}-page-${pageNo}-image-${embedded}.png`, mimeType: "image/png", page: pageNo, nearbyText: text, metadata: { page: pageNo, embeddedPdfImage: true, imageIndex: embedded, width, height, ocrUsed } });
      }
      // Keep a page capture as separate layout evidence; it remains unassigned unless identifiers support a match.
      images.push({ buffer: rendered, sourceName: `${path.basename(fileName)}-page-${pageNo}.png`, mimeType: "image/png", page: pageNo, nearbyText: text, metadata: { page: pageNo, renderedPageCapture: true, embeddedImageCount: embedded, textExtracted: Boolean(text), textExtractionMethod: ocrUsed ? "OCR" : ocrUnavailable ? "OCR_UNAVAILABLE" : "PDF_TEXT", extractedText: text } });
      try {
        rows.push(...parsePdfTable(text).map((row) => ({ ...row, rowNumber: (pageNo - 1) * 10000 + row.rowNumber })));
      } catch {
        // Brochure/slide layouts do not have a header row. Preserve only text
        // that looks like a printed product heading and keep it for review.
        rows.push(...parsePdfProductPage(text, pageNo));
      }
    }
  } finally { await worker?.terminate(); }
  // Image-led brochures often have no table at all. Return the extracted page
  // captures even when OCR/text does not yield structured product rows so the
  // upload route can save a review batch instead of discarding the PDF.
  return { rows, images };
}
