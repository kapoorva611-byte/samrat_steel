import request from "supertest";
import { app } from "../../app.js";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { it, expect, beforeEach } from "vitest";
import { prisma } from "../../db.js";
import { loginWith } from "../../tests/login.js";
import { resetDb } from "../../tests/helpers.js";
import {
  adjustStock,
  decideStockRequest,
  dispatchTransfer,
  transferStock,
} from "../inventory/stock.service.js";
import { today } from "./pricing.js";
import { PERMISSIONS } from "../../auth/permissions.js";
type Agent = Awaited<ReturnType<typeof loginWith>>;
const root = "/api/sales";
const docs = root + "/documents";
const post = (agent: Agent, form: object, key = randomUUID()) =>
  agent.post(docs).set("Idempotency-Key", key).send({ form });
const act = (agent: Agent, id: number, body: object, key = randomUUID()) =>
  agent
    .post(docs + "/" + id + "/actions")
    .set("Idempotency-Key", key)
    .send(body);
const cash = (amount: string) => ({ method: "Cash", amount });
const buyer = {
  name: "Sample Buyer",
  phone: "0000000123",
  type: "Retailer",
  address: "Demo Road, Sample Town",
};
beforeEach(resetDb);
async function setup(count = 5) {
  const admin = await loginWith([...PERMISSIONS], "admin@example.test", "Admin");
  const staff = await loginWith(
    ["sales.use", "stock.view", "catalogue.view", "returns.record"],
    "staff@example.test",
    "Billing Staff",
  );
  const manager = await loginWith(
    ["sales.use", "stock.view", "catalogue.view", "returns.record", "stock.transfer"],
    "manager@example.test",
    "Godown Manager",
  );
  const place = await prisma.godown.create({ data: { name: "Demo Showroom", type: "SHOWROOM" } });
  const other = await prisma.godown.create({ data: { name: "Other godown" } });
  const users = await prisma.user.findMany({ orderBy: { id: "asc" } });
  const userId = users[0]!.id,
    godownId = place.id;
  for (const user of users.slice(1))
    await prisma.godownAssignment.create({ data: { userId: user.id, godownId } });
  const product = await prisma.product.create({
    data: {
      name: "Amber stacking chair",
      modelCode: "AC-21",
      brand: { create: { name: "Demo Home" } },
      category: { create: { name: "Chairs" } },
      variants: {
        create: [
          { sku: "RED-1", colour: "Brick Red", listPrice: 100 },
          { sku: "GREY-1", colour: "Grey", listPrice: 100 },
        ],
      },
    },
    include: { variants: { orderBy: { id: "asc" } } },
  });
  const [v, w] = product.variants;
  const variantId = v!.id;
  await prisma.stockLevel.create({ data: { godownId, variantId, quantity: count, countedAt: new Date() } });
  const line = (quantity: number, id = variantId) => ({ variantId: id, rate: "100", quantity });
  const form = (quantity = 1) => ({
    kind: "BILL",
    godownId,
    buyer: {},
    items: [line(quantity)],
    payments: [cash(String(100 * quantity))],
  });
  const stock = () =>
    prisma.stockLevel.findUniqueOrThrow({ where: { variantId_godownId: { variantId, godownId } } });
  const lookup = async (id = variantId) =>
    (await admin.get(root + "/items?godownId=" + godownId).expect(200)).body.find(
      (p: { id: number }) => p.id === id,
    );
  return {
    admin,
    staff,
    manager,
    place,
    other,
    product,
    userId,
    godownId,
    variantId,
    second: w!.id,
    line,
    form,
    stock,
    lookup,
  };
}
it("competing last units, retries, invalid multi-item rollback and concurrent numbering", async () => {
  const { staff, manager, form, line, second, stock, variantId } = await setup(10);
  await post(staff, { ...form(3), items: [line(2), line(1, second)] }).expect(409);
  expect((await stock()).quantity).toBe(10);
  expect(await prisma.salesDocument.count()).toBe(0);
  const results = await Promise.all([post(staff, form(7)), post(manager, form(7))]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  const key = randomUUID();
  const both = await Promise.all([post(staff, form(), key), post(staff, form(), key)]);
  expect(both.map((r) => r.status)).toEqual([201, 201]);
  expect(both[0].body.id).toBe(both[1].body.id);
  await post(staff, form(2), key).expect(409);
  await Promise.all([post(staff, form()).expect(201), post(manager, form()).expect(201)]);
  expect((await stock()).quantity).toBe(0);
  const invoices = await prisma.salesDocument.findMany();
  expect(new Set(invoices.map((i) => i.number)).size).toBe(4);
  expect(await prisma.stockMovement.count({ where: { variantId, reason: "SALE" } })).toBe(4);
});
it("protects held units from transfers, adjustments, other sales and duplicate dispatch", async () => {
  const { admin, staff, form, stock, variantId, userId, godownId, other } = await setup();
  const bill = (await post(staff, { ...form(4), deferred: true }).expect(201)).body;
  expect(await stock()).toMatchObject({ quantity: 5, reserved: 4 });
  await post(admin, form(2)).expect(409);
  const transfer = await transferStock({
    variantId,
    fromGodownId: godownId,
    toGodownId: other.id,
    quantity: 2,
    userId,
  });
  await expect(dispatchTransfer({ transferId: transfer.id, quantity: 2, userId })).rejects.toMatchObject({
    status: 409,
  });
  await expect(
    adjustStock({ variantId, godownId, userId, quantityChange: -2, reason: "DAMAGE", note: "Test" }),
  ).rejects.toMatchObject({ status: 409 });
  const key = randomUUID(),
    lines = [{ lineId: bill.lines[0].id, quantity: 2 }];
  await Promise.all([1, 2].map(() => act(staff, bill.id, { action: "DISPATCH", lines }, key).expect(200)));
  expect(await stock()).toMatchObject({ quantity: 3, reserved: 2 });
  await act(staff, bill.id, { action: "DELIVER", lines }).expect(200);
  await act(staff, bill.id, { action: "CANCEL", reason: "Test" }).expect(403);
  await act(admin, bill.id, { action: "CANCEL", reason: "Test" }).expect(200);
  expect(await stock()).toMatchObject({ quantity: 3, reserved: 0 });
  const ret = { action: "RETURN", usable: 2, damaged: 0, lineId: bill.lines[0].id, reason: "Returned" };
  expect(
    (await Promise.all([act(staff, bill.id, ret), act(staff, bill.id, ret)])).map((r) => r.status).sort(),
  ).toEqual([200, 409]);
  const request = await prisma.stockRequest.findFirstOrThrow();
  const decisions = await Promise.allSettled(
    [1, 2].map(() => decideStockRequest({ userId, requestId: request.id, decision: "APPROVE" })),
  );
  expect(decisions.filter((v) => v.status === "fulfilled")).toHaveLength(1);
  expect((await stock()).quantity).toBe(5);
  await act(admin, bill.id, {
    action: "REFUND",
    amount: "400",
    method: "Cash",
    reason: "Cancelled sale",
  }).expect(200);
  await act(admin, bill.id, { action: "REFUND", amount: "1", method: "Cash", reason: "Repeat" }).expect(400);
});
it("checks role, location, combined discount, GST, split and concurrent payments and customer statement", async () => {
  const { admin, staff, manager, form, line, other, godownId } = await setup();
  await post(manager, { ...form(), godownId: other.id }).expect(403);
  await manager.get(root + "/daily").expect(403);
  await staff
    .put(root + "/settings")
    .send({ discountLimit: "20" })
    .expect(403);
  await admin
    .put(root + "/settings")
    .send({
      discountLimit: "10",
      taxMode: "EXCLUSIVE",
      gstRate: "10",
      gstin: "00ABCDE0000Z0ZZ",
      address: "Example",
    })
    .expect(200);
  const sample = {
    ...form(2),
    buyer,
    items: [{ ...line(2), rate: "95", discount: { mode: "₹", value: "5" } }],
    discount: { mode: "₹", value: "5" },
    deliveryCharge: "20",
    payments: [cash("100"), { method: "UPI", amount: "20", confirmed: true, reference: "TEST-123" }],
    cashTendered: "120",
  };
  await post(staff, { ...sample, discount: { mode: "%", value: "10" } }).expect(403);
  await post(staff, { ...sample, buyer: {} }).expect(400);
  await post(staff, { ...sample, payments: [{ method: "UPI", amount: "100" }] }).expect(400);
  const bill = (await post(manager, sample).expect(201)).body;
  expect(bill.snapshot.totals).toMatchObject({
    tax: "20.00",
    total: "220.00",
    balance: "100.00",
    change: "20.00",
  });
  const k = randomUUID();
  await Promise.all(
    [1, 2].map(() => act(staff, bill.id, { action: "PAYMENT", payment: cash("60") }, k).expect(200)),
  );
  const results = await Promise.all([
    act(staff, bill.id, { action: "PAYMENT", payment: cash("40") }),
    act(manager, bill.id, { action: "PAYMENT", payment: cash("40") }),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const ledger = (await admin.get(root + "/customers/" + bill.customerId).expect(200)).body;
  expect(ledger.due).toBe("0.00");
  expect(ledger.entries).toHaveLength(5);
  expect(
    (await admin.get(root + "/daily").expect(200)).body.groups.reduce(
      (s: number, r: { collected: string }) => s + Number(r.collected),
      0,
    ),
  ).toBe(220);
  expect(
    (
      await staff
        .get(root + "/items?godownId=" + godownId + "&customerId=" + bill.customerId + "&q=Brick")
        .expect(200)
    ).body[0].previous,
  ).toBe("95.00");
  await staff.get(docs + "?q=sample").expect(200);
  await prisma.godownAssignment.deleteMany();
  await manager.get(docs + "/" + bill.id + "/pdf").expect(404);
  await act(manager, bill.id, { action: "CREDIT", reason: "Test", amount: "1" }).expect(403);
});
const confirm = { manualConfirmed: true, manualReason: "Verified at counter" };
it("creates missing models, opens a genuinely uncounted location once and records a separate sale", async () => {
  const { admin, staff, manager, godownId, form, line, lookup } = await setup(0);
  expect((await lookup()).counted).toBe(true);
  const item = { godownId, name: "Sample table", colour: "Green", model: "TB-10" };
  await staff
    .post(root + "/items")
    .send(item)
    .expect(403);
  const p = (
    await admin
      .post(root + "/items")
      .send(item)
      .expect(201)
  ).body;
  await admin
    .post(root + "/items")
    .send(item)
    .expect(409);
  expect(p.counted).toBe(false);
  const sale = {
    ...form(5),
    ...confirm,
    items: [{ ...line(5, p.id), physical: 50, stockVersion: p.version }],
  };
  await post(manager, sale).expect(403);
  const results = await Promise.all([post(admin, sale), post(admin, sale)]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  expect(await prisma.stockLevel.findFirst({ where: { variantId: p.id } })).toMatchObject({ quantity: 45 });
  expect(await prisma.stockMovement.findMany({ orderBy: { id: "asc" } })).toMatchObject([
    { quantityChange: 50, referenceType: "SALE_OPENING" },
    { quantityChange: -5, reason: "SALE" },
  ]);
});
it("adjusts 5 to 15 before selling 10, preserves reservations and rolls back exceptions on another line failure", async () => {
  const { admin, form, line, stock, lookup, second } = await setup();
  const change = { ...line(10), physical: 15, stockVersion: (await lookup()).version };
  await post(admin, { ...form(11), ...confirm, items: [change, line(1, second)] }).expect(409);
  expect(await prisma.stockMovement.count()).toBe(0);
  await post(admin, { ...form(10), items: [change] }).expect(400);
  const key = randomUUID();
  await Promise.all(
    [1, 2].map(() => post(admin, { ...form(10), ...confirm, items: [change] }, key).expect(201)),
  );
  expect((await stock()).quantity).toBe(5);
  expect(
    (await prisma.stockMovement.findMany({ orderBy: { id: "asc" } })).map((m) => m.quantityChange),
  ).toEqual([10, -10]);
  await post(admin, { ...form(3), deferred: true }).expect(201);
  const fix = { ...line(6), physical: 8, stockVersion: (await lookup()).version };
  await post(admin, { ...form(6), ...confirm, items: [fix] }).expect(400);
  await post(admin, { ...form(6), ...confirm, items: [{ ...fix, physical: 10 }] }).expect(201);
  expect(await stock()).toMatchObject({ quantity: 4, reserved: 3 });
});
it("bills unrecorded shortfalls only with explicit admin approval, reconciles without deducting historical sales", async () => {
  const { admin, manager, form, line, second, lookup, stock, variantId, godownId } = await setup();
  const first = { ...line(10), untracked: 5, stockVersion: (await lookup()).version };
  const unknown = { ...line(2, second), untracked: 2, stockVersion: (await lookup(second)).version };
  const sale = { ...form(12), buyer, payments: [], ...confirm, items: [first, unknown] };
  await post(manager, sale).expect(403);
  await post(admin, { ...sale, items: [{ ...first, untracked: 6 }] }).expect(400);
  const bill = (await post(admin, sale).expect(201)).body;
  expect(bill.balance).toBe("1200");
  expect((await manager.get(root + "/customers/" + bill.customerId + "/balance").expect(200)).body.due).toBe(
    "1200.00",
  );
  expect((await stock()).quantity).toBe(0);
  expect(await prisma.stockMovement.findMany()).toMatchObject([{ variantId, quantityChange: -5 }]);
  expect(await prisma.stockLevel.count({ where: { variantId: second } })).toBe(0);
  expect((await admin.get(root + "/untracked").expect(200)).body).toHaveLength(2);
  const reconcile = {
    action: "RECONCILE",
    lineId: bill.lines.find((l: { variantId: number }) => l.variantId === second).id,
    reason: "Current count entered",
  };
  await act(admin, bill.id, reconcile).expect(400);
  await prisma.stockLevel.create({
    data: { godownId, variantId: second, quantity: 20, countedAt: new Date() },
  });
  await act(admin, bill.id, reconcile).expect(200);
  expect((await prisma.stockLevel.findFirstOrThrow({ where: { variantId: second } })).quantity).toBe(20);
  await admin
    .put(root + "/settings")
    .send({ allowManual: false })
    .expect(200);
  await post(admin, sale).expect(403);
});
it("revises a zero-stock quote, reserves an order and converts only once", async () => {
  const { staff, admin, form, line, stock } = await setup();
  const quote = { ...form(6), kind: "QUOTE", buyer, payments: [], validUntil: "2099-12-31" };
  const q = (await post(staff, quote).expect(201)).body;
  expect(q.balance).toBe("0");
  const revision = (await post(staff, { ...quote, sourceId: q.id }).expect(201)).body;
  expect(await stock()).toMatchObject({ quantity: 5, reserved: 0 });
  await act(staff, revision.id, { action: "ACCEPT" }).expect(200);
  const order = (await post(staff, { ...quote, sourceId: revision.id, kind: "ORDER" }).expect(201)).body;
  expect(await stock()).toMatchObject({ quantity: 5, reserved: 5 });
  await post(staff, { ...form(6), sourceId: order.id }).expect(409);
  const bill = { ...form(5), sourceId: order.id, items: [line(5)] };
  const results = await Promise.all([post(staff, bill), post(admin, bill)]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  expect(await stock()).toMatchObject({ quantity: 0, reserved: 0 });
  expect(await prisma.stockMovement.count()).toBe(1);
});
it("renders immutable multipage, quotation and receipt PDFs with matching totals and no internal labels", async () => {
  const { admin, form, product, line, variantId } = await setup(100);
  await prisma.productVariant.update({ where: { id: variantId }, data: { colour: null, colourCode: "49" } });
  const shade = await prisma.brandColour.create({
    data: { brandId: product.brandId, code: "49", name: "Dream Grey", swatchHex: "#61666b" },
  });
  const path = "../output/pdf";
  const sample = process.env.SALES_SAMPLES === "1";
  if (sample) fs.mkdirSync(path, { recursive: true });
  await admin
    .put(root + "/settings")
    .send({
      address: "Demonstration address · Darbhanga, Bihar",
      terms: "Sample only. Please check the goods on delivery.",
      footer: "Thank you for visiting · DEMO",
    })
    .expect(200);
  const customer = { ...buyer, business: "Fictional School", type: "School" };
  const bill = (
    await post(admin, {
      ...form(3),
      buyer: customer,
      saveCustomer: true,
      items: [{ ...line(3), rate: "850.50" }],
      payments: [cash("1500")],
      deliveryCharge: "150",
      discount: { mode: "%", value: "5" },
    }).expect(201)
  ).body;
  const quote = (
    await post(admin, {
      ...form(3),
      kind: "QUOTE",
      buyer: customer,
      payments: [],
      validUntil: "2099-12-31",
      advance: "100",
      items: [{ ...line(3), rate: "850.50" }],
    }).expect(201)
  ).body;
  await prisma.brandColour.update({ where: { id: shade.id }, data: { name: "Changed shade" } });
  await prisma.product.update({ where: { id: product.id }, data: { name: "New catalogue name" } });
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  async function check(id: number, format: string, name: string, multi = false) {
    const pdf = (
      await admin
        .get(docs + "/" + id + "/pdf?format=" + format)
        .expect(200)
        .expect("Content-Type", /pdf/)
    ).body as Buffer;
    if (sample) fs.writeFileSync(path + "/" + name + ".pdf", pdf);
    const task = getDocument({ data: new Uint8Array(pdf), useSystemFonts: true });
    const doc = await task.promise;
    let text = "";
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      text += (await page.getTextContent()).items.map((i) => ("str" in i ? i.str : "")).join(" ");
      if (format !== "A4") expect((page.view[2]! * 25.4) / 72).toBeCloseTo(Number(format), 0);
    }
    if (multi) expect(doc.numPages).toBeGreaterThan(1);
    else {
      expect(text).toContain("Amber stacking chair");
      expect(text).toMatch(/Dream\s+Grey\s*·\s*49/);
      expect(text).not.toMatch(/UNTRACKED|New catalogue name|Changed shade/);
      if (id === bill.id) expect(text.replace(/[,\s]/g, "")).toContain(bill.snapshot.totals.total);
    }
    await task.destroy();
  }
  await check(bill.id, "A4", "Sample-Invoice");
  await check(bill.id, "58", "Sample-58mm");
  await check(bill.id, "80", "Sample-80mm");
  await check(quote.id, "A4", "Sample-Quotation");
  await admin.get(root + "/customers/" + bill.customerId + "/pdf").expect(200);
  expect(await prisma.stockMovement.count()).toBe(1);
  const options = await prisma.productVariant.createManyAndReturn({
    data: Array.from({ length: 56 }, (_, i) => ({
      productId: product.id,
      sku: "LONG-" + i,
      size: "Wide base folding chair for school and office use " + (i + 1),
    })),
  });
  const large = (
    await post(admin, {
      ...form(),
      kind: "QUOTE",
      validUntil: "2099-12-31",
      payments: [],
      items: options.map((v) => line(1, v.id)),
    }).expect(201)
  ).body;
  await check(large.id, "A4", "Sample-Multipage", true);
}, 95000);
it("allocates visits, advance and opening balances once, records collections separately and reverses without deleting", async () => {
  const { staff, admin, manager, form, godownId, other } = await setup();
  const id = (
    await staff
      .post(root + "/customers")
      .send({ buyer, godownId })
      .expect(201)
  ).body.id;
  const account = root + "/customers/" + id;
  const check = async () => (await staff.get(account).expect(200)).body;
  const write = (a: Agent, data: object, k = randomUUID()) =>
    a
      .post(account + "/entries")
      .set("Idempotency-Key", k)
      .send(data);
  const opening = { action: "OPENING", amount: "30.50", dueDate: "2027-01-01" };
  await write(staff, opening).expect(403);
  await write(admin, opening).expect(201);
  await write(admin, opening).expect(409);
  const sale = { ...form(), buyer, customerId: id, payments: [] };
  const one = (await post(staff, sale).expect(201)).body;
  const two = (await post(manager, sale).expect(201)).body;
  const paid = {
    action: "PAYMENT",
    payment: { method: "UPI", amount: "40.50", notes: "First visit", confirmed: true, reference: "TEST001" },
    invoiceIds: [two.id],
  };
  const k = randomUUID();
  const [first, again] = await Promise.all([
    write(manager, paid, k).expect(201),
    write(manager, paid, k).expect(201),
  ]);
  expect(first.body).toEqual(again.body);
  await write(manager, paid).expect(409);
  expect((await check()).due).toBe("190.00");
  expect((await staff.get(docs + "/" + two.id)).body.balance).toBe("59.5");
  const pending = (await staff.get(root + "/customers?q=Sample&pending=1").expect(200)).body;
  expect(pending[0]).toMatchObject({ id, dueDate: "2027-01-01", lastPayment: today() });
  const pay = (amount: string) => ({ action: "PAYMENT", payment: cash(amount) });
  await write(staff, pay("40.50")).expect(201);
  expect((await staff.get(docs + "/" + one.id)).body.balance).toBe("90");
  const last = (
    await write(manager, {
      action: "PAYMENT",
      payment: { method: "Bank transfer", amount: "200", confirmed: true },
    }).expect(201)
  ).body;
  expect(await check()).toMatchObject({ due: "0.00", advance: "50.50", balance: "-50.50" });
  expect((await staff.get(root + "/customers?pending=1")).body).toEqual([]);
  await post(staff, { ...sale, expectedAdvance: "20" }).expect(409);
  await post(staff, { ...sale, expectedAdvance: "50.50" }).expect(201);
  expect(await check()).toMatchObject({ due: "49.50", advance: "0.00", balance: "49.50" });
  const daily = (await admin.get(root + "/daily").expect(200)).body.groups;
  const sum = (field: string) =>
    daily.reduce((v: number, r: Record<string, string>) => v + Number(r[field]), 0);
  expect(sum("sales")).toBe(300);
  expect(sum("collected")).toBe(281);
  const correction = { action: "REVERSE", eventId: last.eventId, reason: "Wrong amount" };
  await write(manager, correction).expect(403);
  await write(admin, correction).expect(201);
  await write(admin, correction).expect(409);
  const statement = await check();
  expect(statement).toMatchObject({ due: "249.50", balance: "249.50", advance: "0.00" });
  expect(statement.entries.find((e: { id: number }) => e.id === last.eventId).reversed).toBe(true);
  const pdf = (
    await staff
      .get(account + "/payments/" + first.body.eventId + "/pdf")
      .expect(200)
      .expect("Content-Type", /pdf/)
  ).body;
  if (process.env.SALES_SAMPLES === "1") {
    fs.mkdirSync("../output/pdf", { recursive: true });
    fs.writeFileSync("../output/pdf/Sample-Payment.pdf", pdf);
    const statementPdf = await staff.get(account + "/pdf").expect(200);
    fs.writeFileSync("../output/pdf/Sample-Khata.pdf", statementPdf.body);
  }
  const foreign = (
    await admin
      .post(root + "/customers")
      .send({ buyer, godownId: other.id })
      .expect(201)
  ).body;
  await staff
    .post(root + "/customers/" + foreign.id + "/entries")
    .set("Idempotency-Key", randomUUID())
    .send(pay("1"))
    .expect(403);
  await prisma.godownAssignment.deleteMany();
  await staff.get(account + "/payments/" + first.body.eventId + "/pdf").expect(404);
});

it("serializes two payments, applies the excess only once, and audits direct payment corrections", async () => {
  const { admin, staff, form } = await setup();
  const first = (
    await post(staff, { ...form(), buyer, saveCustomer: true, payments: [cash("10")] }).expect(201)
  ).body;
  const path = root + "/customers/" + first.customerId;
  const pay = (data: object) =>
    admin
      .post(path + "/entries")
      .set("Idempotency-Key", randomUUID())
      .send(data);
  const eventId = first.events.find((e: { action: string }) => e.action === "PAYMENT").id;
  await pay({ action: "REVERSE", eventId, reason: "Incorrect" }).expect(201);
  await Promise.all([1, 2].map(() => pay({ action: "PAYMENT", payment: cash("60") }).expect(201)));
  expect((await admin.get(path)).body).toMatchObject({ advance: "20.00", due: "0.00", balance: "-20.00" });
  const next = { ...form(), buyer, customerId: first.customerId, payments: [] };
  await Promise.all([1, 2].map(() => post(staff, next).expect(201)));
  expect((await admin.get(path)).body).toMatchObject({ advance: "0.00", due: "180.00", balance: "180.00" });
});
it("accepts independent advances, honours the payment date and keeps historical opening corrections visible", async () => {
  const { admin, staff, manager, form, godownId } = await setup();
  const customerId = (
    await staff
      .post(root + "/customers")
      .send({ buyer, godownId })
      .expect(201)
  ).body.id;
  const account = root + "/customers/" + customerId;
  const write = (a: Agent, body: object) =>
    a
      .post(account + "/entries")
      .set("Idempotency-Key", randomUUID())
      .send(body);
  const entry = (await write(admin, { action: "OPENING", amount: "10" }).expect(201)).body;
  await write(admin, { action: "REVERSE", eventId: entry.eventId, reason: "Wrong customer" }).expect(201);
  const old = "2024-06-21";
  await write(manager, { action: "PAYMENT", payment: { ...cash("115.25"), paymentDate: old } }).expect(201);
  expect((await admin.get(root + "/daily?day=" + old).expect(200)).body.groups[0]).toMatchObject({
    bills: 0,
    collected: "115.25",
  });
  const bill = (
    await post(staff, { ...form(), buyer, customerId, expectedAdvance: "100", payments: [] }).expect(201)
  ).body;
  expect(bill.snapshot.advanceUsed).toBe("100.00");
  expect(bill.snapshot.totals.balance).toBe("0.00");
  expect((await admin.get(account)).body).toMatchObject({ advance: "15.25", balance: "-15.25", due: "0.00" });
  await write(staff, { action: "PAYMENT", payment: { ...cash("1"), paymentDate: "2999-01-01" } }).expect(400);
  await write(staff, { action: "PAYMENT", payment: cash("0") }).expect(400);
  await write(staff, { action: "PAYMENT", payment: cash("1.011") }).expect(400);
});

it("uses advances after correcting an older payment and reverses all allocations once", async () => {
  const { admin, form } = await setup();
  const bill = (
    await post(admin, { ...form(), buyer, saveCustomer: true, payments: [cash("60")] }).expect(201)
  ).body;
  const path = root + "/customers/" + bill.customerId;
  const write = (body: object) =>
    admin
      .post(path + "/entries")
      .set("Idempotency-Key", randomUUID())
      .send(body);
  const receipt = (await write({ action: "PAYMENT", payment: cash("95") }).expect(201)).body;
  const original = bill.events.find((e: { action: string }) => e.action === "PAYMENT");
  await write({ action: "REVERSE", eventId: original.id, reason: "Test correction" }).expect(201);
  expect((await admin.get(path)).body).toMatchObject({ due: "5.00", advance: "0.00", balance: "5.00" });
  await write({ action: "REVERSE", eventId: receipt.eventId, reason: "Second correction" }).expect(201);
  expect((await admin.get(path)).body).toMatchObject({ due: "100.00", advance: "0.00", balance: "100.00" });
});
it("distinguishes two admins with the same name and keeps original roles without storing credentials", async () => {
  const { admin, staff, manager, form, godownId, userId } = await setup();
  const original = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const password = "Testing-only-1245";
  const second = await prisma.user.create({
    data: {
      name: original.name,
      roleId: original.roleId,
      email: "second@example.test",
      passwordHash: original.passwordHash,
    },
  });
  const otherAdmin = request.agent(app);
  await otherAdmin
    .post("/api/auth/login")
    .send({ email: second.email, password: "password-123456" })
    .expect(200);
  await otherAdmin
    .put(root + "/settings")
    .send({ discountLimit: "5" })
    .expect(200);
  const staffRole = await prisma.role.findUniqueOrThrow({ where: { name: "Billing Staff" } });
  const target = (
    await admin
      .post("/api/users")
      .send({
        name: "Counter",
        email: "counter@example.test",
        password,
        roleId: staffRole.id,
        godownIds: [godownId],
      })
      .expect(201)
  ).body;
  await otherAdmin
    .patch("/api/users/" + target.id)
    .send({ isActive: false })
    .expect(200);
  await admin
    .post("/api/users/" + target.id + "/reset-password")
    .send({ password })
    .expect(200);
  const bill = (await post(admin, form()).expect(201)).body;
  await act(otherAdmin, bill.id, { action: "CANCEL", reason: "Correction" }).expect(200);
  const q = (
    await post(manager, { ...form(), kind: "QUOTE", validUntil: "2099-12-31", payments: [] }).expect(201)
  ).body;
  await act(staff, q.id, { action: "ACCEPT" }).expect(200);
  await prisma.user.update({ where: { id: second.id }, data: { name: "Changed", roleId: staffRole.id } });
  await otherAdmin.get(root + "/activity").expect(403);
  const all = (await admin.get(root + "/activity").expect(200)).body.rows;
  expect(all).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ userId: original.id, action: "ACCOUNT_CREATED", targetId: target.id }),
      expect.objectContaining({ userId: second.id, action: "ACCOUNT_UPDATED", targetId: target.id }),
      expect.objectContaining({ userId: original.id, action: "PASSWORD_RESET", targetId: target.id }),
      expect.objectContaining({ userId: second.id, action: "SALES_SETTINGS" }),
      expect.objectContaining({ userId: original.id, action: "ISSUE", kind: "BILL", targetId: bill.id }),
      expect.objectContaining({
        userId: second.id,
        name: original.name,
        role: "Admin",
        action: "CANCEL",
        targetId: bill.id,
      }),
      expect.objectContaining({ role: "Godown Manager", action: "ISSUE", kind: "QUOTE", targetId: q.id }),
      expect.objectContaining({ role: "Billing Staff", action: "ACCEPT", targetId: q.id }),
      expect.objectContaining({ kind: "STOCK", action: "SALE", location: "Demo Showroom" }),
    ]),
  );
  expect(JSON.stringify(all)).not.toContain(password);
  expect(JSON.stringify(all)).not.toContain("passwordHash");
  const filtered = (await admin.get(root + "/activity?employee=" + second.id).expect(200)).body.rows;
  expect(filtered.length).toBe(3);
  expect(filtered.every((row: { userId: number }) => row.userId === second.id)).toBe(true);
});

it("lets assigned staff and managers bill and quote without customer data but never bypass location or finance checks", async () => {
  const { admin, staff, manager, form, other, godownId } = await setup(10);
  const walkIn = { ...form(), buyer: undefined };
  const quote = { ...walkIn, kind: "QUOTE", payments: [], validUntil: "2099-12-31" };
  const remote = (await post(admin, { ...quote, godownId: other.id }).expect(201)).body;
  const customer = (
    await admin
      .post(root + "/customers")
      .send({ buyer: { name: "Existing" }, godownId })
      .expect(201)
  ).body;
  const separate = (
    await admin
      .post(root + "/customers")
      .send({ buyer: { name: "Elsewhere" }, godownId: other.id })
      .expect(201)
  ).body;
  for (const actor of [staff, manager]) {
    const bill = (await post(actor, walkIn).expect(201)).body;
    expect(bill.customerId).toBeNull();
    const offered = (await post(actor, quote).expect(201)).body;
    await actor.get(docs + "/" + offered.id + "/pdf").expect(200);
    await actor.get(docs + "/" + bill.id + "/pdf").expect(200);
    await post(actor, { ...walkIn, sourceId: offered.id }).expect(201);
    await post(actor, { ...walkIn, payments: [] }).expect(400);
    await post(actor, { ...walkIn, payments: [], customerId: customer.id }).expect(201);
    await post(actor, { ...quote, godownId: other.id }).expect(403);
    await actor.get(docs + "/" + remote.id).expect(404);
    await actor.get(docs + "/" + remote.id + "/pdf").expect(404);
    await actor.get(root + "/customers/" + separate.id).expect(404);
    await actor
      .post(root + "/preview")
      .send({ ...quote, customerId: separate.id })
      .expect(403);
    await actor.get(root + "/activity").expect(403);
    await actor.get(root + "/daily").expect(403);
    await actor
      .put(root + "/settings")
      .send({ allowManual: true })
      .expect(403);
    await actor
      .post(root + "/items")
      .send({ name: "Unauthorized", godownId })
      .expect(403);
    await act(actor, bill.id, { action: "CANCEL", reason: "x" }).expect(403);
    await act(actor, bill.id, { action: "REFUND", amount: "5", method: "Cash", reason: "x" }).expect(403);
    await post(actor, { ...quote, discount: { mode: "%", value: "20" } }).expect(403);
    expect(
      (await actor.get(docs + "?kind=QUOTE").expect(200)).body.rows.map((r: { id: number }) => r.id),
    ).not.toContain(remote.id);
  }
  expect(await prisma.customer.count()).toBe(2);
});
it("keeps one model photo and distinguishes variants by approved samples, brand colour names and codes", async () => {
  const { product, variantId, second, staff, godownId, line, form, stock, userId } = await setup();
  const brandId = product.brandId;
  await prisma.productVariant.update({ where: { id: variantId }, data: { colour: null, colourCode: "28" } });
  await prisma.productVariant.update({
    where: { id: second },
    data: { colour: null, colourCode: "49", size: "Large" },
  });
  const third = await prisma.productVariant.create({
    data: { productId: product.id, sku: "WINE-3", colourCode: "76" },
  });
  const photo = await prisma.productImage.create({
    data: { productId: product.id, fileKey: "shared-chair", kind: "PHOTO" },
  });
  const sample = await prisma.productImage.create({
    data: { productId: product.id, variantId, kind: "COLOUR_SAMPLE", fileKey: "sample-28" },
  });
  await prisma.productImage.create({
    data: {
      productId: product.id,
      variantId: third.id,
      kind: "COLOUR_SAMPLE",
      fileKey: "pending-76",
      approvalStatus: "PENDING",
    },
  });
  const batch = await prisma.catalogueImport.create({
    data: { sourceName: "sample", sourceType: "PDF", sourceHash: "sample", uploadedById: userId },
  });
  const source = await prisma.catalogueImportImage.create({
    data: {
      sourceName: "sample",
      sourceFileKey: "sample",
      thumbnailFileKey: "small",
      importId: batch.id,
      mimeType: "image/webp",
      extractionMetadata: {},
      matchEvidence: {},
      reviewStatus: "APPROVED",
      rightsStatus: "VERIFIED",
    },
  });
  const library = await prisma.brandColour.create({
    data: { brandId, code: "49", name: "Dream Grey", swatchImageId: source.id, swatchHex: "#61666b" },
  });
  await prisma.brandColour.createMany({
    data: [
      { brandId, code: "28", name: "Umbra", swatchHex: "#966739" },
      { brandId, code: "76", name: "Red Wine", swatchHex: "#ca393b" },
    ],
  });
  const lookup = async (q = "") =>
    (
      await staff
        .get(root + "/items")
        .query({ godownId, q })
        .expect(200)
    ).body;
  expect(await lookup()).toMatchObject([
    {
      id: variantId,
      option: "Umbra · 28",
      imageId: photo.id,
      swatch: { name: "Umbra", code: "28", sampleImageId: sample.id },
    },
    {
      id: second,
      option: "Dream Grey · 49 · Large",
      imageId: photo.id,
      swatch: { library: { brandId, id: library.id }, sampleImageId: null },
    },
    {
      id: third.id,
      option: "Red Wine · 76",
      imageId: photo.id,
      swatch: { hex: "#ca393b", sampleImageId: null },
    },
  ]);
  expect(await lookup("chair dream grey")).toMatchObject([{ id: second }]);
  await prisma.catalogueImportImage.update({
    where: { id: source.id },
    data: { rightsStatus: "UNREVIEWED" },
  });
  expect((await lookup("Dream"))[0].swatch.library).toBeNull();
  await prisma.productVariant.update({
    where: { id: second },
    data: { colour: "Blue", swatchHex: "#123456" },
  });
  expect(await lookup("dream")).toHaveLength(0);
  expect((await lookup("Blue"))[0].swatch).toMatchObject({ name: "Blue", hex: "#123456", library: null });
  await prisma.product.create({
    data: {
      name: "Other chair",
      brand: { create: { name: "Other brand" } },
      category: { connect: { id: product.categoryId } },
      variants: { create: { sku: "OTHER-1", colourCode: "28" } },
    },
  });
  expect(await lookup("Umbra")).toHaveLength(1);
  expect((await lookup("OTHER-1"))[0]).toMatchObject({
    option: "28",
    swatch: { name: null, code: "28", hex: null, sampleImageId: null },
  });
  const sale = (
    await post(staff, {
      ...form(),
      items: [{ ...line(1), option: "Wrong", swatch: { name: "Wrong" } }],
    }).expect(201)
  ).body;
  expect(sale.snapshot.totals.lines[0]).toMatchObject({
    id: variantId,
    option: "Umbra · 28",
    swatch: { sampleImageId: sample.id },
  });
  expect((await stock()).quantity).toBe(4);
  expect(await prisma.stockMovement.findMany({ select: { variantId: true } })).toEqual([{ variantId }]);
});
