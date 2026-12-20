import { afterAll, beforeEach, describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import { prisma } from "../../db.js";
import { createFixture, levelOf, resetDb } from "../../tests/helpers.js";
import { closePurchaseInvoice, createInvoice, createSupplier, decideGoodsReceipt, submitGoodsReceipt } from "./purchase.service.js";

let fixture: Awaited<ReturnType<typeof createFixture>>;
let adminId: number;

beforeEach(async () => {
  await resetDb();
  fixture = await createFixture();
  const role = await prisma.role.create({ data: { name: "Admin", permissions: ["stock.manage"] } });
  adminId = (await prisma.user.create({ data: { name: "Admin", email: "admin@example.com", passwordHash: await bcrypt.hash("password-123456", 4), roleId: role.id } })).id;
});

afterAll(async () => { await prisma.$disconnect(); });

describe("purchase invoice and goods receipt reconciliation", () => {
  it("prevents duplicate supplier records by case-insensitive name and GSTIN", async () => {
    await createSupplier({ name: "Acme Furniture", address: "Patna", phone: "9876543210", email: "sales@acme.test", gstin: "10ABCDE1234F1Z5" });
    await expect(createSupplier({ name: "acme furniture" })).rejects.toThrow("Supplier already exists");
    await expect(createSupplier({ name: "Another Company", gstin: "10ABCDE1234F1Z5" })).rejects.toThrow("Supplier already exists");
  });

  it("does not add invoice quantities to stock and adds only approved usable physical quantity", async () => {
    const supplier = await createSupplier("Supplier One");
    const invoice = await createInvoice({ userId: adminId, supplierId: supplier.id, invoiceNumber: "INV-100", destinationGodownId: fixture.mainId, lines: [{ variantId: fixture.variantId, invoiceQuantity: 1000 }] });
    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(0);
    const receipt = await submitGoodsReceipt({
      userId: fixture.userId, invoiceId: invoice.id, godownId: fixture.mainId,
      lines: [{ invoiceLineId: invoice.lines[0]!.id, usableQty: 980, damagedQty: 0, rejectedQty: 0, note: "20 short" }],
    });
    expect(receipt.status).toBe("PENDING");
    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(0);
    await decideGoodsReceipt({ userId: adminId, receiptId: receipt.id, decision: "APPROVE" });
    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(980);
    expect((await prisma.purchaseInvoice.findUniqueOrThrow({ where: { id: invoice.id } })).status).toBe("PARTIALLY_RECEIVED");
    const movement = await prisma.stockMovement.findFirstOrThrow({ where: { referenceType: "GOODS_RECEIPT" } });
    expect(movement.quantityChange).toBe(980);
    expect((await prisma.goodsReceiptLine.findFirstOrThrow()).shortageQty).toBe(20);
  });

  it("tracks partial deliveries and excludes damaged/rejected quantities from approved stock", async () => {
    const supplier = await createSupplier("Supplier One");
    const invoice = await createInvoice({ userId: adminId, supplierId: supplier.id, invoiceNumber: "INV-200", destinationGodownId: fixture.mainId, lines: [{ variantId: fixture.variantId, invoiceQuantity: 10 }] });
    const invoiceLineId = invoice.lines[0]!.id;
    const first = await submitGoodsReceipt({ userId: fixture.userId, invoiceId: invoice.id, godownId: fixture.mainId, lines: [{ invoiceLineId, usableQty: 4, damagedQty: 1, rejectedQty: 1 }] });
    await decideGoodsReceipt({ userId: adminId, receiptId: first.id, decision: "APPROVE" });
    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(4);
    const second = await submitGoodsReceipt({ userId: fixture.userId, invoiceId: invoice.id, godownId: fixture.mainId, lines: [{ invoiceLineId, usableQty: 4, damagedQty: 0, rejectedQty: 0 }] });
    await decideGoodsReceipt({ userId: adminId, receiptId: second.id, decision: "APPROVE" });
    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(8);
    expect((await prisma.purchaseInvoice.findUniqueOrThrow({ where: { id: invoice.id } })).status).toBe("RECEIVED");
  });

  it("prevents duplicate approval from changing stock twice", async () => {
    const supplier = await createSupplier("Supplier One");
    const invoice = await createInvoice({ userId: adminId, supplierId: supplier.id, invoiceNumber: "INV-300", destinationGodownId: fixture.mainId, lines: [{ variantId: fixture.variantId, invoiceQuantity: 4 }] });
    const receipt = await submitGoodsReceipt({ userId: fixture.userId, invoiceId: invoice.id, godownId: fixture.mainId, lines: [{ invoiceLineId: invoice.lines[0]!.id, usableQty: 4, damagedQty: 0, rejectedQty: 0 }] });
    await decideGoodsReceipt({ userId: adminId, receiptId: receipt.id, decision: "APPROVE" });
    await expect(decideGoodsReceipt({ userId: adminId, receiptId: receipt.id, decision: "APPROVE" })).rejects.toThrow("already been decided");
    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(4);
  });

  it("requires pending receipts to be decided before outstanding invoice quantities are resolved", async () => {
    const supplier = await createSupplier("Supplier One");
    const invoice = await createInvoice({ userId: adminId, supplierId: supplier.id, invoiceNumber: "INV-400", destinationGodownId: fixture.mainId, lines: [{ variantId: fixture.variantId, invoiceQuantity: 10 }] });
    const receipt = await submitGoodsReceipt({ userId: fixture.userId, invoiceId: invoice.id, godownId: fixture.mainId, lines: [{ invoiceLineId: invoice.lines[0]!.id, usableQty: 4, damagedQty: 0, rejectedQty: 0 }] });
    await expect(closePurchaseInvoice({ userId: adminId, invoiceId: invoice.id, reason: "Supplier credit note" })).rejects.toThrow("pending goods receipts");
    await prisma.goodsReceipt.update({ where: { id: receipt.id }, data: { status: "REJECTED" } });
    const closed = await closePurchaseInvoice({ userId: adminId, invoiceId: invoice.id, reason: "Supplier credit note covers outstanding quantity" });
    expect(closed.status).toBe("CLOSED");
    expect(closed.closureNote).toContain("credit note");
  });
});
