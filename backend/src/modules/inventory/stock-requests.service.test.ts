import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../../db.js";
import { createFixture, levelOf, resetDb } from "../../tests/helpers.js";
import { decideStockRequest, receiveStock, submitCustomerReturn, submitStockRequest } from "./stock.service.js";

let fixture: Awaited<ReturnType<typeof createFixture>>;
let adminId: number;

beforeEach(async () => {
  await resetDb();
  fixture = await createFixture();
  const role = await prisma.role.create({ data: { name: "Admin", permissions: ["stock.manage"] } });
  adminId = (await prisma.user.create({
    data: { name: "Admin", email: "admin@example.com", passwordHash: "x", roleId: role.id },
  })).id;
  await receiveStock({ userId: fixture.userId, variantId: fixture.variantId, godownId: fixture.mainId, quantity: 20 });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("stock approval requests", () => {
  it("keeps an addition pending and out of approved stock until one Admin approval", async () => {
    const request = await submitStockRequest({
      type: "ADDITION", userId: fixture.userId, variantId: fixture.variantId, godownId: fixture.mainId,
      quantity: 6, reasonText: "Found during count", note: "Six boxed chairs behind the rack",
    });
    expect(request.status).toBe("PENDING");
    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(20);

    const approved = await decideStockRequest({ userId: adminId, requestId: request.id, decision: "APPROVE", approvedQuantity: 5 });
    expect(approved).toMatchObject({ status: "APPROVED", approvedQuantity: 5, stockBefore: 20, stockAfter: 25, decidedById: adminId });
    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(25);
    expect(await prisma.stockMovement.count({ where: { referenceType: "STOCK_REQUEST", referenceId: String(request.id) } })).toBe(1);
    await expect(decideStockRequest({ userId: adminId, requestId: request.id, decision: "APPROVE" })).rejects.toThrow("already been decided");
    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(25);
  });

  it("requires a different user to decide and leaves rejected requests out of stock", async () => {
    const request = await submitStockRequest({
      type: "ADDITION", userId: fixture.userId, variantId: fixture.variantId, godownId: fixture.mainId,
      quantity: 4, reasonText: "Unexpected units", note: "Need a recount",
    });
    await expect(decideStockRequest({ userId: fixture.userId, requestId: request.id, decision: "APPROVE" })).rejects.toThrow("own stock request");
    const rejected = await decideStockRequest({ userId: adminId, requestId: request.id, decision: "REJECT", rejectionReason: "Count does not match" });
    expect(rejected.status).toBe("REJECTED");
    expect(rejected.rejectionReason).toBe("Count does not match");
    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(20);
    expect(await prisma.stockMovement.count({ where: { referenceType: "STOCK_REQUEST" } })).toBe(0);
  });

  it("applies an approved discrepancy as a recorded reduction", async () => {
    const request = await submitStockRequest({
      type: "DISCREPANCY", userId: fixture.userId, variantId: fixture.variantId, godownId: fixture.mainId,
      quantity: 3, reasonText: "Damaged on arrival", discrepancyReason: "DAMAGE", note: "Three units have broken legs",
    });
    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(20);
    const approved = await decideStockRequest({ userId: adminId, requestId: request.id, decision: "APPROVE" });
    expect(approved).toMatchObject({ status: "APPROVED", stockBefore: 20, stockAfter: 17 });
    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(17);
    expect((await prisma.stockMovement.findFirstOrThrow({ where: { referenceId: String(request.id) } })).quantityChange).toBe(-3);
  });

  it("rejects reductions greater than approved stock", async () => {
    const request = await submitStockRequest({
      type: "DISCREPANCY", userId: fixture.userId, variantId: fixture.variantId, godownId: fixture.mainId,
      quantity: 25, reasonText: "Missing stock", discrepancyReason: "MISSING", note: "Counted shelf is empty",
    });
    await expect(decideStockRequest({ userId: adminId, requestId: request.id, decision: "APPROVE" })).rejects.toThrow("only 20 units");
    const unchanged = await prisma.stockRequest.findUniqueOrThrow({ where: { id: request.id } });
    expect(unchanged.status).toBe("PENDING");
    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(20);
  });

  it("keeps customer returns pending and adds only Admin-approved usable units", async () => {
    const request = await submitCustomerReturn({
      userId: fixture.userId,
      variantId: fixture.variantId,
      godownId: fixture.mainId,
      usableQuantity: 4,
      damagedQuantity: 2,
      reasonText: "Customer returned damaged packaging",
      note: "Two units are not usable",
    });
    expect(request).toMatchObject({ source: "CUSTOMER_RETURN", quantity: 4, damagedQuantity: 2, status: "PENDING" });
    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(20);

    const approved = await decideStockRequest({ userId: adminId, requestId: request.id, decision: "APPROVE", approvedQuantity: 3 });
    expect(approved).toMatchObject({ source: "CUSTOMER_RETURN", quantity: 4, damagedQuantity: 2, approvedQuantity: 3, stockBefore: 20, stockAfter: 23 });
    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(23);
    expect((await prisma.stockMovement.findFirstOrThrow({ where: { referenceId: String(request.id) } })).quantityChange).toBe(3);
  });

  it("records damaged-only customer returns without adding usable stock", async () => {
    const request = await submitCustomerReturn({
      userId: fixture.userId,
      variantId: fixture.variantId,
      godownId: fixture.mainId,
      usableQuantity: 0,
      damagedQuantity: 2,
      reasonText: "Customer return arrived damaged",
    });
    const approved = await decideStockRequest({ userId: adminId, requestId: request.id, decision: "APPROVE", approvedQuantity: 0 });
    expect(approved).toMatchObject({ status: "APPROVED", approvedQuantity: 0, damagedQuantity: 2, stockBefore: 20, stockAfter: 20 });
    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(20);
    expect(await prisma.stockMovement.count({ where: { referenceId: String(request.id) } })).toBe(0);
  });
});
