import { createCanvas } from "@napi-rs/canvas";
import { afterAll, beforeEach, expect, it } from "vitest";
import { prisma } from "../../db.js";
import { resetDb } from "../../tests/helpers.js";
import { invoiceIndex, invoiceMatcher } from "./invoiceMatching.js";
import { loginWith } from "../../tests/login.js";

const rows = [
  "TAX INVOICE",
  "EXAMPLE FURNITURE PVT LTD",
  "Bill No: 02775",
  "Bill Date: 12/12/2026",
  "GSTIN: 10ABCDE1234F1Z5",
  "Bill To: Samrat Steel",
  "Product Description    HSN    Total Qty   Unit   Rate",
  "1 WONDER CHAIR        94037000   72.000   U   232.54",
  "2 GREEN TABLE         94037000   12.000   U   510.00",
  "Invoice Total: 22862.88",
];
function invoice(scanned = false) {
  const canvas = createCanvas(1800, 1300);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, 1800, 1300);
  ctx.fillStyle = "black";
  ctx.font = "40px Arial";
  rows.forEach((row, i) => ctx.fillText(row, 65, 90 + i * 90));
  if (!scanned) return canvas.toBuffer("image/png");
  return canvas.toBuffer("image/jpeg", 95);
}

function pdf(image?: Buffer) {
  const stream = image
    ? "q 540 0 0 390 0 300 cm /Scan Do Q"
    : "BT /F 11 Tf 20 780 Td " + rows.map((row) => "(" + row + ") Tj 0 -22 Td").join(" ") + " ET";
  const entries = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 560 800] /Resources << /Font << /F 4 0 R >> /XObject << /Scan 6 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream",
    image
      ? "<< /Type /XObject /Subtype /Image /Width 1800 /Height 1300 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " +
        image.length +
        " >>\nstream\n" +
        image.toString("latin1") +
        "\nendstream"
      : "<< >>",
  ];
  let data = "%PDF-1.4\n";
  let xref = "xref\n0 7\n0000000000 65535 f \n";
  entries.forEach((entry, i) => {
    xref += String(data.length).padStart(10, "0") + " 00000 n \n";
    data += String(i + 1) + " 0 obj\n" + entry + "\nendobj\n";
  });
  return Buffer.from(
    data + xref + "trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n" + data.length + "\n%%EOF",
    "latin1",
  );
}

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());
it("reviews PDF lines, confirms one suggested match and excludes an incorrect row without adding stock", async () => {
  const agent = await loginWith(["purchases.manage"]);
  const supplier = await prisma.supplier.create({
    data: { name: "Example Furniture Pvt Ltd", gstin: "10ABCDE1234F1Z5" },
  });
  const godown = await prisma.godown.create({ data: { name: "Main" } });
  await prisma.product.create({
    data: {
      name: "Wonder Chair",
      brand: { create: { name: "Example" } },
      category: { create: { name: "Seats" } },
      variants: { create: { sku: "WC-1" } },
    },
  });
  const batch = (await agent.post("/api/purchases/imports").attach("file", pdf(), "bill.pdf").expect(201))
    .body;
  expect(batch).toMatchObject({ invoiceNumber: "02775", supplierId: supplier.id, invoiceTotal: "22862.88" });
  expect(batch.lines).toHaveLength(2);
  const base = "/api/purchases/imports/" + batch.id;
  await agent
    .patch(base)
    .send({ supplierId: supplier.id, invoiceNumber: "02775", destinationGodownId: godown.id })
    .expect(200);
  await agent.post(base + "/approve").expect(400);
  const first = batch.lines.find((l: { description: string }) => l.description === "WONDER CHAIR");
  expect(first).toMatchObject({ matchClass: "POSSIBLE", quantity: 72, unitCost: "232.54" });
  for (const row of batch.lines)
    await agent
      .patch(base + "/lines/" + row.id)
      .send({ ...row, matchClass: "EXACT", skipped: row.id !== first.id })
      .expect(200);
  const header = {supplierId:supplier.id,invoiceNumber:"02775",destinationGodownId:godown.id};
  await agent.patch(base).send({...header,reviewedQuantity:84}).expect(200);
  await agent.patch(base).send(header).expect(200);
  const conflict=await agent.post(base+"/approve").expect(400);
  expect(conflict.body.error).toMatch(/total pieces/);
  expect(await prisma.purchaseInvoice.count()).toBe(0);
  await agent.patch(base).send({...header,reviewedQuantity:72}).expect(200);
  const saved = (await agent.post(base + "/approve").expect(201)).body;
  expect(saved.lines).toHaveLength(1);
  expect(await prisma.stockMovement.count()).toBe(0);
  expect(await prisma.stockLevel.count()).toBe(0);
  await agent.post(base + "/approve").expect(409);
  await agent.post("/api/purchases/imports").attach("file", pdf(), "renamed.pdf").expect(409);
  expect(await prisma.supplierProductMapping.count()).toBe(1);
});
it.each(["photo", "scan"])(
  "reads a local %s without remote OCR",
  async (kind) => {
    const agent = await loginWith(["purchases.manage"]);
    const scan = kind === "scan";
    const batch = (
      await agent
        .post("/api/purchases/imports")
        .attach("file", scan ? pdf(invoice(true)) : invoice(), scan ? "scan.pdf" : "photo.png")
        .expect(201)
    ).body;
    expect(batch.extractedHeader.extracted?.ocrUsed, batch.extractionError).toBe(true);
    expect(batch.invoiceNumber, batch.rawText).toBe("02775");
    expect(batch.lines[0], batch.rawText).toMatchObject({ quantity: 72, unitCost: "232.54" });
  },
  45000,
);
it("keeps uncertain variants unassigned and uses confirmed supplier descriptions first", () => {
  const variants = ["Blue", "Black"].map((colour, i) => ({
    id: i + 1,
    sku: "S-" + i,
    colour,
    colourCode: null,
    size: null,
    product: { name: "Sapphire Shark", brand: { name: "West" }, modelCode: "SHP" },
  }));
  const row = { description: "SAPPHIRE SHARK CHAIR", supplierProductCode: null };
  const streamed = invoiceIndex([], [row]);
  streamed.add(variants[0]!);
  expect(streamed.match(row, false).variantId).toBe(1);
  streamed.add(variants[1]!);
  expect(streamed.match(row, false).variantId).toBeNull();
  const match = invoiceMatcher(variants, []);
  expect(match(row, false).variantId).toBeNull();
  expect(match({ ...row, description: "Sapphire Shark Blue" }, false).variantId).toBe(1);
  expect(match({ ...row, supplierProductCode: "S-1" }, false)).toMatchObject({
    variantId: 2,
    matchClass: "EXACT",
  });
  expect(invoiceMatcher([variants[0]!], [])(row, false).matchClass).toBe("POSSIBLE");
  expect(
    invoiceMatcher([variants[0]!], [])({ ...row, description: "Saphire Shark Chair" }, false).variantId,
  ).toBe(1);
  const remembered = invoiceMatcher(variants, [
    { supplierProductCode: "@NAME:SAPPHIRE SHARK CHAIR", variantId: 2 },
  ]);
  expect(remembered(row, false)).toMatchObject({ variantId: 2, matchClass: "EXACT" });
});
it("rejects repeated bill numbers in an April–March year but supports reuse in another year", async () => {
  const admin = await loginWith(["purchases.manage"]);
  const supplier = await prisma.supplier.create({ data: { name: "West" } });
  const godown = await prisma.godown.create({ data: { name: "Main" } });
  const product = await prisma.product.create({
    data: {
      name: "Chair",
      brand: { create: { name: "West" } },
      category: { create: { name: "Seats" } },
      variants: { create: { sku: "A1" } },
    },
    include: { variants: true },
  });
  const approve = (date: string) =>
    admin
      .post("/api/purchases/invoices")
      .send({
        supplierId: supplier.id,
        invoiceNumber: "SR-5",
        invoiceDate: date,
        destinationGodownId: godown.id,
        lines: [{ variantId: product.variants[0]!.id, invoiceQuantity: 1 }],
      });
  await approve("2026-12-12").expect(201);
  await approve("2027-03-31").expect(409);
  await approve("2027-04-01").expect(201);
});

it("creates invoice-only models at receipt approval, reuses existing variants and rolls conflicts back", async () => {
  const admin = await loginWith(["purchases.manage", "stock.manage", "catalogue.manage", "catalogue.view", "stock.view"]);
  const manager = await loginWith(["stock.request"], "counter@example.test");
  const reviewer = await loginWith(["stock.manage", "purchases.manage"], "limited@example.test");
  const supplier = await prisma.supplier.create({ data: { name: "Example Furniture Pvt Ltd", gstin: "10ABCDE1234F1Z5" } });
  const shop = await prisma.godown.create({ data: { name: "Shop" } });
  const counter = await prisma.user.findUniqueOrThrow({ where: { email: "counter@example.test" } });
  await prisma.godownAssignment.create({ data: { userId: counter.id, godownId: shop.id } });
  const base = "/api/purchases";
  const upload = (await admin.post(base + "/imports").attach("file", pdf(), "invoice.pdf").expect(201)).body;
  const url = base + "/imports/" + upload.id;
  await admin.patch(url).send({ supplierId: supplier.id, invoiceNumber: "02775", destinationGodownId: shop.id }).expect(200);
  const [a, b] = upload.lines;
  const proposal = (row: typeof a, name: string) => ({
    ...row, variantId: null, matchClass: "UNMATCHED", newModel: { name, brand: "Example", category: "Furniture" },
  });
  const path = (row: typeof a) => url + "/lines/" + row.id;
  await reviewer.patch(path(a)).send(proposal(a, a.description)).expect(403);
  await admin.patch(path(a)).send(proposal(a, a.description)).expect(200);
  await admin.patch(path(b)).send(proposal(b, a.description.toLowerCase())).expect(200);
  await admin.post(url + "/approve").expect(409);
  await admin.patch(path(b)).send(proposal(b, b.description)).expect(200);
  const invoice = (await admin.post(url + "/approve").expect(201)).body;
  expect(await prisma.product.count()).toBe(0);
  const list = (await manager.get(base + "/invoices").expect(200)).body;
  expect(list[0].lines[0].newModel.brand).toBe("Example");
  const one = invoice.lines.find((l: {description: string}) => l.description === a.description);
  const two = invoice.lines.find((l: {description: string}) => l.description === b.description);
  const receipt = (await manager.post(base + "/invoices/" + invoice.id + "/receipts").send({
    godownId: shop.id,
    lines: [
      { invoiceLineId: one.id, physicallyReceivedQty: 6, damagedQty: 1, rejectedQty: 1 },
      { invoiceLineId: two.id, physicallyReceivedQty: 4, damagedQty: 0, rejectedQty: 0 },
    ],
  }).expect(201)).body;
  expect(await prisma.product.count()).toBe(0);
  expect(await prisma.stockLevel.count()).toBe(0);
  const decision = base + "/receipts/" + receipt.id + "/decision";
  await reviewer.post(decision).send({ decision: "APPROVE" }).expect(403);
  const existing = await prisma.product.create({ data: {
    name: b.description.toLowerCase(), brand: {create:{name:"EXAMPLE"}}, category: {create:{name:"Furniture"}},
    variants: {create:[{sku:"GT-1", colour:"Black"},{sku:"GT-2", colour:"Blue"}]},
  }, include: { variants:true } });
  await admin.post(decision).send({ decision: "APPROVE" }).expect(409);
  expect(await prisma.stockMovement.count()).toBe(0);
  expect(await prisma.product.count()).toBe(1);
  const approve = () => admin.post(decision).send({ decision: "APPROVE", links: [
    { invoiceLineId: two.id, variantId: existing.variants[0]!.id },
  ] });
  const results = await Promise.all([approve(), approve()]);
  expect(results.map((r) => r.status).sort()).toEqual([200,409]);
  expect(await prisma.product.count()).toBe(2);
  expect(await prisma.productVariant.count()).toBe(3);
  expect(await prisma.supplierProductMapping.count()).toBe(2);
  const product = await prisma.product.findFirstOrThrow({where:{name:a.description},include:{variants:true}});
  expect(product.isPublished).toBe(false);
  expect(await prisma.stockLevel.findFirst({where:{variantId:product.variants[0]!.id}})).toMatchObject({quantity:4, godownId:shop.id});
  const more = (await manager.post(base + "/invoices/" + invoice.id + "/receipts").send({
    godownId: shop.id, lines: [{invoiceLineId:one.id, physicallyReceivedQty:1,damagedQty:0,rejectedQty:0}],
  }).expect(201)).body;
  await admin.post(base + "/receipts/" + more.id + "/decision").send({decision:"APPROVE"}).expect(200);
  expect(await prisma.product.count()).toBe(2);
  expect(await prisma.stockMovement.count()).toBe(3);
  expect(await prisma.stockLevel.findFirst({where:{variantId:product.variants[0]!.id}})).toMatchObject({quantity:5});
}, 60000);

it("rechecks two invoice imports for the same unstocked model under concurrent count approval", async () => {
  const admin = await loginWith(["purchases.manage", "stock.manage", "catalogue.manage"], "admin@example.test", "Admin");
  const manager = await loginWith(["stock.request"], "counter@example.test");
  const supplier = await prisma.supplier.create({ data: { name: "Example" } });
  const shop = await prisma.godown.create({ data: { name: "Shop" } });
  const user = await prisma.user.findUniqueOrThrow({ where: { email: "counter@example.test" } });
  await prisma.godownAssignment.create({ data: { godownId: shop.id, userId: user.id } });
  const ids = [];
  for (const qty of [2, 3]) {
    const sheet = Buffer.from("SKU,Quantity,Unit Cost\nSUP-100," + qty + ",120");
    const batch = (await admin.post("/api/purchases/imports").attach("file", sheet, "bill.csv").expect(201)).body;
    const url = "/api/purchases/imports/" + batch.id;
    await admin.patch(url).send({ supplierId: supplier.id, invoiceNumber: "B-" + qty, destinationGodownId: shop.id }).expect(200);
    const line = batch.lines[0];
    await admin.patch(url + "/lines/" + line.id).send({
      ...line, sellingPrice:"245.50", newModel: { name: qty === 2 ? "Oak Chair" : "OAK CHAIR", brand: "Oak", modelCode: "O-100" },
    }).expect(200);
    const invoice = (await admin.post(url + "/approve").expect(201)).body;
    const receipt = (await manager.post("/api/purchases/invoices/" + invoice.id + "/receipts").send({
      godownId: shop.id,
      lines: [{ invoiceLineId: invoice.lines[0].id, physicallyReceivedQty: qty, damagedQty: 0, rejectedQty: 0 }],
    }).expect(201)).body;
    ids.push(receipt.id);
  }
  expect(await prisma.product.count()).toBe(0);
  await Promise.all(ids.map((id) => admin.post("/api/purchases/receipts/" + id + "/decision")
    .send({decision:"APPROVE"}).expect(200)));
  expect(await prisma.product.count()).toBe(1);
  expect(await prisma.productVariant.count()).toBe(1);
  expect(await prisma.supplierProductMapping.count()).toBe(1);
  expect((await prisma.productVariant.findFirstOrThrow()).listPrice?.toString()).toBe("245.5");
  expect(await prisma.stockLevel.findMany()).toMatchObject([{quantity:5}]);
  expect(await prisma.stockMovement.count()).toBe(2);
}, 60000);
