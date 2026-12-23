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

export async function readQuantities(file?: Express.Multer.File, purpose: "stock" | "invoice" = "stock") {
  assertSheet(file);
  const rows = await parseCatalogueFile(file.originalname, file.buffer);
  if (!rows.length || rows.length > 20000) throw new AppError("Provide 1 to 20,000 rows");
  const seen = new Set<string>();
  const items = rows.flatMap(({ rowNumber, values }) => {
    const data = Object.fromEntries(Object.entries(values).map(([k,v]) => [normal(k), v]));
    const sku = (data.sku ?? "").toUpperCase();
    const entered = data.quantity ?? data.qty;
    // Blanks in the pre-filled stock sheet mean "not counted". Zero is a real count.
    if (purpose === "stock" && data["variant id"] && entered === "") return [];
    const quantity = whole(entered ?? "");
    if (purpose === "invoice") {
      data.description ||= data["product name"] || data.product || data["model name"] || data["model code"] || "";
    }
    let error: string | null = null;
    if (!sku && purpose === "stock") error = "SKU is required";
    else if (!sku && !data.description) error = "Enter a description or SKU";
    else if (sku && seen.has(sku)) error = "Duplicate SKU";
    else if (quantity === null) error = "Use a non-negative whole quantity";
    if (sku) seen.add(sku);
    return [{ rowNumber, sku, quantity, error, data }];
  });
  if (!items.length) throw new AppError("Fill in at least one quantity");
  return items;
}

// Keep SKU cells as text, including codes with leading zeros. Quantities start blank.
export async function stockSheet(db: Prisma.TransactionClient) {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([["SKU","Quantity","Product","Brand","Model Code","Colour","Colour Code","Size","Variant ID"]]);
  sheet["!cols"] = [22,14,36,24,20,20,16,22,12].map(wch => ({wch}));
  let after = 0;
  let count = 0;
  for (;;) {
    const page = await db.productVariant.findMany({
      where: { id: { gt: after }, isActive: true, product: { isActive: true } },
      select: { id:true, sku:true, colour:true, colourCode:true, size:true,
        product:{select:{name:true, modelCode:true, brand:{select:{name:true}}}} },
      orderBy: {id:"asc"}, take:500,
    });
    count += page.length;
    if (count > 20000) throw new AppError("Use a filtered stock list for more than 20,000 variants.");
    XLSX.utils.sheet_add_aoa(sheet, page.map(v => [
      v.sku, "", v.product.name, v.product.brand.name, v.product.modelCode ?? "",
      v.colour ?? "", v.colourCode ?? "", v.size ?? "", v.id,
    ]), {origin:-1});
    if (page.length < 500) break;
    after = page[page.length - 1]!.id;
  }
  sheet["!autofilter"] = {ref: sheet["!ref"]!};
  XLSX.utils.book_append_sheet(book, sheet, "Stock");
  return XLSX.write(book, {type:"buffer", bookType:"xlsx", compression:true}) as Buffer;
}

// Match only the identifiers present in the sheet, including case-ambiguous
// results. Callers still check active products and reject ambiguous SKUs.
export async function sheetVariantIds(db: Prisma.TransactionClient, rows: { sku: string }[]) {
  const keys = [...new Set(rows.map(row => normal(row.sku)).filter(Boolean))];
  if (!keys.length) return [];
  if (!keys.length) return [];
  const matches = await db.$queryRaw<{ id: number }[]>`
    SELECT id FROM product_variants WHERE lower(trim(sku)) = ANY(${keys}::text[])`;
  return matches.map(m => m.id);
}
