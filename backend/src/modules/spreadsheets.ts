import type { Prisma } from "../generated/prisma/client.js";
import * as XLSX from "xlsx";
import type { Response } from "express";
import { AppError } from "../errors.js";
import { parseCatalogueFile } from "./catalogue/catalogueImport.parser.js";

const samples = {
  catalogue: [
    ["Brand","Category","Product Name","Model Name","Model Code","SKU","Colour","Colour Code","Size","Material","Price","Description","Specifications","Quantity","Image"],
    ["Riverwood","Chairs","Dining Chair","Aster","AST-10","AST-10-BK","Black","08","Standard","Steel",1850,"Stackable chair","Finish: Matte; Warranty: 1 year","",""],
    ["Riverwood","Chairs","Dining Chair","Aster","AST-10","AST-10-RD","Red","12","Standard","Steel",1850,"Stackable chair","Finish: Matte; Warranty: 1 year","",""],
    ["Riverwood","Tables","Coffee Table","Lake","LK-20","LK-20","","","","Wood",3200,"","Shape: Round","",""],
  ],
  stock: [["SKU","Quantity"],["AST-10-BK",15],["AST-10-RD",7],["LK-20",0]],
  invoice: [["SKU","Quantity","Unit Cost","Description"],["AST-10-BK",1000,1250,"Aster Black"],["AST-10-RD",15,1250,"Aster Red"]],
};

export function template(kind: keyof typeof samples) {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet(samples[kind]);
  sheet["!cols"] = samples[kind][0]!.map((_, i) => ({ wch: Math.max(15, ...samples[kind].map(row => String(row[i]).length + 3)) }));
  XLSX.utils.book_append_sheet(book, sheet, kind);
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
export function download(res: Response, kind: keyof typeof samples) {
  res.attachment("samrat-" + kind + ".xlsx").send(template(kind));
}
export function assertSheet(file: Express.Multer.File | undefined): asserts file is Express.Multer.File {
  if (!file || !/\.(csv|xlsx)$/i.test(file.originalname)) throw new AppError("Choose an Excel (.xlsx) or CSV file");
}
export const normal = (value?: string | null) => value?.trim().toLowerCase() ?? "";
export function whole(value: string) {
  const n = Number(value);
  return /^\d+(?:\.0+)?$/.test(value) && n <= 2147483647 ? n : null;
}

export async function readQuantities(file?: Express.Multer.File) {
  assertSheet(file);
  const rows = await parseCatalogueFile(file.originalname, file.buffer);
  if (!rows.length || rows.length > 20000) throw new AppError("Provide 1 to 20,000 rows");
  const seen = new Set<string>();
  return rows.map(({ rowNumber, values }) => {
    const data = Object.fromEntries(Object.entries(values).map(([k,v]) => [normal(k), v]));
    const sku = (data.sku ?? "").toUpperCase();
    const quantity = whole(data.quantity ?? data.qty ?? "");
    const error = !sku ? "SKU is required" : seen.has(sku) ? "Duplicate SKU" : quantity === null ? "Use a non-negative whole quantity" : null;
    seen.add(sku);
    return { rowNumber, sku, quantity, error, data };
  });
}

// Match only the identifiers present in the sheet, including case-ambiguous
// results. Callers still check active products and reject ambiguous SKUs.
export async function sheetVariantIds(db: Prisma.TransactionClient, rows: { sku: string }[]) {
  const keys = [...new Set(rows.map(row => normal(row.sku)).filter(Boolean))];
  if (!keys.length) return [];
  const matches = await db.$queryRaw<{ id: number }[]>`
    SELECT id FROM product_variants WHERE lower(trim(sku)) = ANY(${keys}::text[])`;
  return matches.map(m => m.id);
}
