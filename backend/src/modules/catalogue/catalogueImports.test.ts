import fs from "node:fs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../../app.js";
import { prisma } from "../../db.js";
import { resetDb } from "../../tests/helpers.js";
import { loginWith } from "../../tests/login.js";
import { parseCatalogueFileDetailed } from "./catalogueImport.parser.js";
import * as XLSX from "xlsx";

function createTextPdf(text: string) {
  const escaped = text.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)");
  const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(pdf, "latin1");
}

function createLinePdf(lines: string[]) {
  const commands = lines.map((line, index) => `(${line.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)")}) Tj${index < lines.length - 1 ? " 0 -14 Td" : ""}`).join(" ");
  const stream = `BT /F1 12 Tf 72 720 Td ${commands} ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) { offsets.push(Buffer.byteLength(pdf, "latin1")); pdf += `${index + 1} 0 obj\n${object}\nendobj\n`; }
  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(pdf, "latin1");
}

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

  it("keeps a PDF review batch and page capture when no product table can be parsed", async () => {
    const agent = await loginWith(["catalogue.manage"]);
    const pdf = createTextPdf("A furniture brochure page with a chair model, dimensions, finish options, and descriptive product details, but no column headings or table layout.");
    const uploaded = await agent.post("/api/catalogue-imports").attach("file", pdf, { filename: "brochure.pdf", contentType: "application/pdf" }).expect(201);
    const detail = await agent.get(`/api/catalogue-imports/${uploaded.body.id}`).expect(200);
    expect(detail.body.rows).toHaveLength(0);
    expect(detail.body.images).toHaveLength(1);
    expect(detail.body.images[0]).toMatchObject({ reviewStatus: "PENDING", extractionMetadata: { textExtractionMethod: "PDF_TEXT" } });
    expect(detail.body.images[0].extractionMetadata.extractedText).toContain("furniture brochure page");
    await agent.get(`/api/catalogue-imports/${uploaded.body.id}/images/${detail.body.images[0].id}/preview`).expect(200).expect("Content-Type", /image\/webp/);
  });

  it("extracts clear product headings and nearby specifications from brochure pages", async () => {
    const pdf = createLinePdf(["Crystal PC", "> Made from premium virgin polycarbonate", "> Unique web design", "W 613 x D 610 x H 804", "Available Colours", "28 49 76", "Crystal PP", "> Crafted from virgin polypropylene", "W 613 x D 610 x H 804"]);
    const parsed = await parseCatalogueFileDetailed("brochure.pdf", pdf);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]?.values["Product Name"]).toBe("Crystal PC");
    expect(parsed.rows[0]?.values.Description).toContain("W 613 x D 610 x H 804");
    expect(parsed.rows[1]?.values["Product Name"]).toBe("Crystal PP");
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
