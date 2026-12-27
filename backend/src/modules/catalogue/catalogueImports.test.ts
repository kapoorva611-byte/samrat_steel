import { invoiceMatcher } from "../purchases/invoiceMatching.js";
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
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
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
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.aoa_to_sheet([
        ["Brand", "Product Name", "Model Code", "Category", "Colour Code"],
        ["Samrat", "Steel Chair", "SC-10", "Chairs", "0012"],
      ]),
      "Models",
    );
    const bytes = XLSX.write(workbook, { bookType: "xlsx", type: "buffer" }) as Buffer;
    const parsed = await parseCatalogueFileDetailed("catalogue.xlsx", bytes);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.values["Colour Code"]).toBe("0012");
  });

  it("keeps PDF uploads out of the spreadsheet endpoint", async () => {
    const agent = await loginWith(["catalogue.manage"]);
    await agent
      .post("/api/catalogue-imports")
      .attach("file", createTextPdf("catalogue"), "catalogue.pdf")
      .expect(400);
    expect(await prisma.catalogueImport.count()).toBe(0);
  });

  it("does not expose obsolete catalogue automation endpoints", async () => {
    const agent = await loginWith(["catalogue.manage"]);
    for (const route of ["images/1/extract-models", "ai-rows/approve-all", "import-models"]) {
      await agent.post("/api/catalogue-imports/1/" + route).expect(404);
    }
  });

  it("reviews and imports a CSV row without publishing it or creating stock history", async () => {
    const agent = await loginWith(["catalogue.manage"]);
    const file = Buffer.from(
      "Brand,Product Name,Model Code,Category,SKU,Colour,Colour Code\nSamrat,Steel Chair,SC-10,Chairs,SC-10-BK,Black,0012\nSamrat,Steel Chair,SC-10,Chairs,SC-10-RD,Red,0013\n",
    );
    const imported = await agent
      .post("/api/catalogue-imports")
      .attach("file", file, "catalogue.csv")
      .expect(201);
    const batchId = imported.body.id as number;
    const row = imported.body.rows[0];
    await agent
      .patch(`/api/catalogue-imports/${batchId}/rows/${row.id}`)
      .send({ decision: "CREATE" })
      .expect(200);
    const result = await agent.post(`/api/catalogue-imports/${batchId}/finalize`).expect(200);
    expect(result.body.imported).toBe(1);
    const product = await prisma.product.findFirstOrThrow({
      where: { modelCode: "SC-10" },
      include: { variants: true },
    });
    expect(product.isPublished).toBe(false);
    expect(product.variants).toHaveLength(2);
    expect(product.variants.map((variant) => variant.colourCode).sort()).toEqual(["0012", "0013"]);
    expect(await prisma.stockMovement.count()).toBe(0);
    expect(await prisma.stockLevel.count()).toBe(0);
  });

  it("ignores quantity columns during catalogue import, creates zero stock and no movement", async () => {
    const agent = await loginWith(["catalogue.manage", "stock.manage"]);
    const godown = await prisma.godown.create({ data: { name: "Main" } });
    const csv = Buffer.from(
      "Brand,Product Name,Model Code,Category,SKU,Colour,Qty\nSamrat,Steel Chair,SC-10,Chairs,SC-10-BK,Black,1200\n",
    );
    const imported = await agent
      .post("/api/catalogue-imports")
      .attach("file", csv, "catalogue.csv")
      .expect(201);
    const row = imported.body.rows[0];
    await agent
      .patch(`/api/catalogue-imports/${imported.body.id}/rows/${row.id}`)
      .send({ decision: "CREATE" })
      .expect(200);
    await agent
      .post(`/api/catalogue-imports/${imported.body.id}/finalize`)
      .send({ godownId: godown.id })
      .expect(200);
    const variant = await prisma.productVariant.findUniqueOrThrow({ where: { sku: "SC-10-BK" } });
    expect(await prisma.stockLevel.count({ where: { variantId: variant.id, godownId: godown.id } })).toBe(0);
    expect(await prisma.stockMovement.count()).toBe(0);
  });
});

it("stages PDF drafts privately, matches invoices and preserves counted stock across editions", async () => {
  const admin = await loginWith(["catalogue.manage", "catalogue.view", "stock.manage", "stock.view"]);
  const staff = await loginWith(["catalogue.view", "stock.view"], "staff@example.test");
  const base = "/api/catalogue-imports";
  const file = createTextPdf("Model: Oak Chair");
  await staff
    .post(base + "/pdf")
    .attach("file", file, "oak.pdf")
    .expect(403);
  const upload = async (bytes: Buffer) => {
    const accepted = await admin
      .post(base + "/pdf")
      .field("brand", "Samrat")
      .field("category", "Chairs")
      .attach("file", bytes, "oak.pdf")
      .expect(202);
    const url = base + "/" + accepted.body.id;
    for (let n = 0; n < 200; n++) {
      const { body } = await admin.get(url).expect(200);
      if (body.pdfProgress.state === "STOPPED") throw new Error("Worker stopped");
      if (body.pdfProgress.state === "READY") return body;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error("Timeout");
  };
  const batch = await upload(file);
  const row = batch.rows[0];
  expect(batch.pdfProgress.done).toEqual([1]);
  expect(row.extractedData.name).toBe("Oak Chair");
  expect((await upload(file)).id).toBe(batch.id);
  const url = base + "/" + batch.id;
  const draftPath = base + "/pdf/" + batch.id;
  await staff.get(draftPath + "/page/1").expect(403);
  await admin
    .post(url + "/finalize")
    .send({ approveAll: true })
    .expect(200);
  expect(await prisma.product.count()).toBe(0);
  const data = {
    ...row.extractedData,
    modelCode: "OAK-1",
    variants: [{ sku: "ARA", colour: "Azure", colourCode: "03", swatchHex: "#2277cc" }, { colour: "Black" }],
  };
  const edit = draftPath + "/rows/" + row.id;
  await admin.patch(edit).send({ data: { ...data, variants: [{ swatchHex: "wrong" }] } }).expect(400);
  await admin.patch(edit).send({ data }).expect(200);
  expect((await admin.get(base)).body[0].remaining).toBe(1);
  expect((await admin.get(url)).body.rows[0].reviewedData.modelCode).toBe("OAK-1");
  const cropped = await admin
    .post(draftPath + "/crop")
    .send({ page: 1, rowId: row.id, x: 0.1, y: 0.02, w: 0.5, h: 0.3 })
    .expect(201);
  const reviewed = (await admin.get(url)).body.rows[0];
  const verify = { rows: [{ id: row.id, reviewedAt: reviewed.reviewedAt }] };
  await staff.post(draftPath + "/verify-all").send(verify).expect(403);
  expect((await admin.post(draftPath + "/verify-all").send(verify).expect(200)).body.verified).toBe(1);
  expect((await admin.post(draftPath + "/verify-all").send(verify).expect(200)).body.verified).toBe(0);
  expect(await prisma.product.count()).toBe(0);
  const godown = await prisma.godown.create({ data: { name: "Shop" } });
  await prisma.godownAssignment.create({
    data: {
      godownId: godown.id,
      userId: (await prisma.user.findUniqueOrThrow({ where: { email: "staff@example.test" } })).id,
    },
  });
  const finalize = () =>
    admin
      .post(url + "/finalize")
      .send({ approveAll: true })
      .expect(200);
  expect((await finalize()).body.imported).toBe(1);
  expect((await finalize()).body.imported).toBe(0);
  expect(await prisma.stockLevel.count()).toBe(0);
  expect(await prisma.stockMovement.count()).toBe(0);
  const variant = await prisma.productVariant.findUniqueOrThrow({
    where: { sku: "ARA" },
    include: { product: { include: { brand: true } } },
  });
  expect(variant.swatchHex).toBe("#2277cc");
  expect((await admin.get(base)).body[0].remaining).toBe(0);
  expect(
    invoiceMatcher([variant], [])({ supplierProductCode: "ARA", description: null }, false).variantId,
  ).toBe(variant.id);
  expect((await staff.get("/api/products?search=OAK-1&colour=Azure")).body.total).toBe(1);
  expect((await staff.get("/api/stock/summary?search=OAK-1")).body.items[0].variants[0].counted).toBe(false);
  const imageUrl = url + "/images/" + cropped.body.id;
  const pendingUrl = base + "/pending-photos";
  await staff.get(pendingUrl).expect(403);
  await staff.get(imageUrl + "/preview?size=medium").expect(403);
  expect((await staff.get("/api/products?browse=true")).body.items[0].images).toEqual([]);
  expect((await staff.get("/api/stock/summary")).body.items[0].images).toEqual([]);
  // A PDF may provide an automatic photo as well as the admin's manual crop.
  const drafts = (await admin.get(pendingUrl).expect(200)).body;
  const pending = drafts.find((p: { id: number }) => p.id === cropped.body.id);
  expect(pending).toMatchObject({ id: cropped.body.id, productId: variant.productId, page: 1, name: "Oak Chair" });
  expect(pending).not.toHaveProperty("sourceFileKey");
  await admin.get(imageUrl + "/preview?size=medium&revision=" + pending.revision).expect("Content-Type", /webp/).expect(200);
  await admin.patch(imageUrl).send({ decision: "APPROVE", rightsStatus: "VERIFIED", revision: "stale" }).expect(409);
  await admin.patch(imageUrl).send({ decision: "APPROVE" }).expect(400);
  const approved = await admin
    .patch(imageUrl)
    .send({ decision: "APPROVE", rightsStatus: "VERIFIED", role: "SECONDARY", revision: pending.revision })
    .expect(201);
  expect((await admin.get(pendingUrl)).body).toEqual(drafts.filter((p: { id: number }) => p.id !== cropped.body.id));
  const ref = { id: approved.body.id, kind: "PHOTO", isPrimary: true, variantId: null };
  expect((await staff.get("/api/products?browse=true")).body.items[0].images[0]).toMatchObject(ref);
  expect((await staff.get("/api/stock/summary")).body.items[0].images[0]).toMatchObject(ref);
  await staff.get("/api/images/" + ref.id + "/thumb").expect("Content-Type", /webp/).expect(200);
  await staff.get("/api/images/" + ref.id + "/medium").expect("Content-Type", /webp/).expect(200);
  await admin.patch(imageUrl).send({ decision: "APPROVE", rightsStatus: "VERIFIED" }).expect(409);
  const chip = await admin.post(draftPath + "/crop").send({
    page: 1, rowId: row.id, x: 0.1, y: 0.02, w: 0.5, h: 0.3, colourCode: "03",
  }).expect(201);
  const suggestion = (await admin.get(pendingUrl)).body.find((p: { id: number }) => p.id === chip.body.id);
  expect(suggestion).toMatchObject({ sampleCode: "03", variantId: variant.id });
  await admin.patch(url + "/images/" + chip.body.id).send({
    decision: "APPROVE", rightsStatus: "VERIFIED", role: "COLOUR_SAMPLE", revision: suggestion.revision,
  }).expect(201);
  expect(await prisma.stockMovement.count()).toBe(0);
  await prisma.stockLevel.create({ data: { variantId: variant.id, godownId: godown.id, quantity: 9 } });
  await prisma.product.update({ where: { id: variant.productId }, data: { description: "Keep" } });
  const next = await upload(createTextPdf("Product: Oak Chair"));
  expect(next.rows[0].matchInfo.productId).toBe(variant.productId);
  await admin
    .patch(base + "/pdf/" + next.id + "/rows/" + next.rows[0].id)
    .send({
      data: {
        ...data,
        variants: [...data.variants, { colour: "Green" }],
        description: "Overwrite?",
        specifications: [{ label: "Material", value: "Wood" }],
      },
      overwrite: ["specifications"],
      verify: true,
    })
    .expect(200);
  await admin
    .post(base + "/" + next.id + "/finalize")
    .send({ approveAll: true })
    .expect(200);
  expect(await prisma.product.count()).toBe(1);
  expect(await prisma.productVariant.count()).toBe(3);
  expect(await prisma.stockLevel.findFirst()).toMatchObject({ variantId: variant.id, quantity: 9 });
  expect(await prisma.product.findFirst()).toMatchObject({
    description: "Keep",
    specifications: [{ label: "Material", value: "Wood" }],
  });
  expect(await prisma.productImage.count({ where: { kind: "PHOTO" } })).toBe(1);
  expect(await prisma.productImage.count({ where: { kind: "COLOUR_SAMPLE", variantId: variant.id } })).toBe(1);

  const later = await upload(createTextPdf("Model: Wooden Seat"));
  const proposal = later.rows[0];
  const path = base+"/pdf/"+later.id;
  const link = {data:{...proposal.extractedData,series:"Natural"},targetProductId:variant.productId,overwrite:["series"]};
  const editLink = path+"/rows/"+proposal.id;
  await admin.patch(editLink).send({...link,verify:true}).expect(409);
  const draft = (await admin.patch(editLink).send(link).expect(200)).body;
  expect(draft.matchInfo).toMatchObject({productId:variant.productId,requiresReview:true});
  const bulk = await admin.post(path+"/verify-all").send({rows:[{id:draft.id,reviewedAt:draft.reviewedAt}]}).expect(200);
  expect(bulk.body.verified).toBe(0);
  await admin.patch(editLink).send({...link,verify:true}).expect(200);
  await admin.post(base+"/"+later.id+"/finalize").send({approveAll:true}).expect(200);
  expect(await prisma.product.findMany()).toMatchObject([{id:variant.productId,name:"Oak Chair",series:"Natural"}]);
  expect(await prisma.productVariant.count()).toBe(3);
  expect(await prisma.stockLevel.findFirst()).toMatchObject({variantId:variant.id,quantity:9});
}, 60000);
