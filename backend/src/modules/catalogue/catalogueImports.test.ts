import fs from "node:fs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../../app.js";
import { prisma } from "../../db.js";
import { resetDb } from "../../tests/helpers.js";
import { loginWith } from "../../tests/login.js";
import { parseCatalogueFileDetailed } from "./catalogueImport.parser.js";
import * as XLSX from "xlsx";

beforeEach(async () => {
  await resetDb();
  await prisma.brand.create({ data: { name: "Samrat" } });
  await prisma.category.create({ data: { name: "Chairs" } });
});
afterAll(async () => {
  fs.rmSync(process.env.UPLOAD_DIR!, { recursive: true, force: true });
  await prisma.$disconnect();
});

describe("manufacturer catalogue imports", () => {
  it("reads workbook rows from XLSX without changing text codes", async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["Brand", "Product Name", "Model Code", "Category", "Colour Code"], ["Samrat", "Steel Chair", "SC-10", "Chairs", "0012"]]), "Models");
    const bytes = XLSX.write(workbook, { bookType: "xlsx", type: "buffer" }) as Buffer;
    const parsed = await parseCatalogueFileDetailed("catalogue.xlsx", bytes);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.values["Colour Code"]).toBe("0012");
  });

  it("reviews and imports a CSV row without publishing it or creating stock history", async () => {
    const agent = await loginWith(["catalogue.manage"]);
    const file = Buffer.from("Brand,Product Name,Model Code,Category,SKU,Colour,Colour Code\nSamrat,Steel Chair,SC-10,Chairs,SC-10-BK,Black,0012\nSamrat,Steel Chair,SC-10,Chairs,SC-10-RD,Red,0013\n");
    const imported = await agent.post("/api/catalogue-imports").attach("file", file, "catalogue.csv").expect(201);
    const batchId = imported.body.id as number;
    const row = imported.body.rows[0];
    await agent.patch(`/api/catalogue-imports/${batchId}/rows/${row.id}`).send({ decision: "CREATE" }).expect(200);
    const result = await agent.post(`/api/catalogue-imports/${batchId}/finalize`).expect(200);
    expect(result.body.imported).toBe(1);
    const product = await prisma.product.findFirstOrThrow({ where: { modelCode: "SC-10" }, include: { variants: true } });
    expect(product.isPublished).toBe(false);
    expect(product.variants).toHaveLength(2);
    expect(product.variants.map((variant) => variant.colourCode).sort()).toEqual(["0012", "0013"]);
    expect(await prisma.stockMovement.count()).toBe(0);
    expect(await prisma.stockLevel.count()).toBe(0);
  });
});
