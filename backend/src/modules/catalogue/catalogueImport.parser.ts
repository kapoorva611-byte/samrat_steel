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
      rows.push(row);
      row = [];
    } else field += char;
  }
  if (quoted) throw new AppError("Unclosed quoted field in CSV");
  row.push(field);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

function rowsToObjects(rows: string[][], firstRowNumber = 1): TabularRow[] {
  if (rows.length < 2) throw new AppError("The file needs a header row and at least one product row");
  const headers = rows[0]!.map((value) => value.trim());
  if (headers.every((header) => !header)) throw new AppError("No column headers were found");
  if (headers.some((h) => !h) || new Set(headers.map(h => h.toLowerCase())).size !== headers.length) throw new AppError("Use distinct, non-empty column headers");
  if (rows.some(row => row.slice(headers.length).some(value => value.trim()))) throw new AppError("There are values beyond the last column header");
  return rows.slice(1).map((values, index) => ({
    rowNumber: firstRowNumber + index + 1,
    values: Object.fromEntries(headers.map((header, column) => [header, (values[column] ?? "").trim()])),
  })).filter((row) => Object.values(row.values).some(Boolean));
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
  try {
    // Enforce the archive limit before handing cell formats to SheetJS.
    if (!zipEntries(buffer).has("xl/workbook.xml")) throw new AppError("Invalid XLSX workbook");
    const book = XLSX.read(buffer, { type: "buffer", sheets: 0 });
    const sheet = book.Sheets[book.SheetNames[0]!];
    if (!sheet?.["!ref"]) throw new AppError("The first sheet is empty");
    const range = XLSX.utils.decode_range(sheet["!ref"]);
    if (range.e.r > 20000 || range.e.c >= 64) throw new AppError("Use up to 20,000 rows and 64 columns per file");
    const cells: string[][] = [];
    for (let r = range.s.r; r <= range.e.r; r++) {
      const row: string[] = [];
      for (let c = range.s.c; c <= range.e.c; c++) {
        const cell = sheet[XLSX.utils.encode_cell({ r, c })];
        if (cell?.f || cell?.t === "e") throw new AppError("Row " + (r + 1) + ": paste values instead of formulas or errors");
        row.push(cell ? cell.t === "n" && !/^0+$/.test(cell.w ?? "") && !/^0\d+$/.test(cell.w ?? "") ? String(cell.v) : XLSX.utils.format_cell(cell) : "");
      }
      cells.push(row);
    }
    while (cells[0]?.length && cells.every(row => !row.at(-1)?.trim())) cells.forEach(row => row.pop());
    return rowsToObjects(cells, range.s.r + 1);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("Cannot read this XLSX workbook. Save it as Excel or CSV and retry.");
  }
}

export async function parseCatalogueFile(fileName: string, buffer: Buffer): Promise<TabularRow[]> {
  const extension = path.extname(fileName).toLowerCase();
  if (extension === ".csv") {
    const text = buffer.toString("utf8");
    if (text.includes("\0") || text.startsWith("%PDF")) throw new AppError("Upload a UTF-8 CSV file");
    const first = text.split(/\r?\n/, 1)[0] ?? "";
    const delimiter = [",", "\t", ";"].sort((a, b) => first.split(b).length - first.split(a).length)[0]!;
    return rowsToObjects(parseDelimited(text, delimiter));
  }
  if (extension === ".xlsx") return parseXlsx(buffer);
  throw new AppError("Upload an XLSX or CSV file");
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
        const drawingPath = path.posix.resolve('/', path.posix.dirname(sheetPath), drawingTarget).slice(1);
        const drawingXml = files.get(drawingPath)?.toString("utf8") ?? "";
        const drawingRelsPath = path.posix.join(path.posix.dirname(drawingPath), "_rels", `${path.posix.basename(drawingPath)}.rels`);
        const drawingRels = files.get(drawingRelsPath)?.toString("utf8") ?? "";
        const relations = new Map([...drawingRels.matchAll(/<Relationship\b([^>]+)\/?\s*>/g)].map((match) => [match[1]!.match(/\bId="([^"]+)"/)?.[1] ?? "", match[1]!.match(/\bTarget="([^"]+)"/)?.[1] ?? ""]));
        for (const anchor of drawingXml.matchAll(/<(?:xdr:)?(?:twoCellAnchor|oneCellAnchor)\b[^>]*>([\s\S]*?)<\/(?:xdr:)?(?:twoCellAnchor|oneCellAnchor)>/g)) {
          const anchorText = anchor[1]!;
          const relId = anchorText.match(/<(?:a:)?blip\b[^>]*\b(?:r:)?embed="([^"]+)"/)?.[1];
          const target = relId ? relations.get(relId) : undefined;
          const from = anchorText.match(/<(?:xdr:)?from>([\s\S]*?)<\/(?:xdr:)?from>/)?.[1] ?? "";
          const row = Number(from.match(/<(?:xdr:)?row>(\d+)</)?.[1] ?? 0);
          const col = Number(from.match(/<(?:xdr:)?col>(\d+)</)?.[1] ?? 0);
          if (!target) continue;
          const mediaPath = path.posix.resolve('/', path.posix.dirname(drawingPath), target).slice(1);
          const media = files.get(mediaPath);
          if (!media) continue;
          const mediaExtension = path.posix.extname(mediaPath).slice(1).toLowerCase();
          const sourceRow = rows.find((item) => item.rowNumber === row + 1);
          images.push({ buffer: media, sourceName: path.posix.basename(mediaPath), mimeType: mediaExtension === "jpg" ? "image/jpeg" : `image/${mediaExtension}`, ...(sheet?.[1] ? { sheet: sheet[1] } : {}), cell: `${col + 1},${row + 1}`, nearbyText: sourceRow ? Object.values(sourceRow.values).join(" ") : "", metadata: { workbookSheet: sheet?.[1], anchor: { column: col + 1, row: row + 1 }, drawingRelation: relId, mediaPath } });
        }
      }
    }
    if (!rows.length) throw new AppError("The workbook needs a header row and product rows");
    return { rows, images };
  }
  return { rows: await parseCatalogueFile(fileName, buffer), images: [] };
}
