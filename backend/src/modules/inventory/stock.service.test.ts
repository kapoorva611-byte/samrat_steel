import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../../db.js";
import { adjustStock, dispatchTransfer, receiveStock, receiveTransfer, transferStock } from "./stock.service.js";
import { createFixture, levelOf, resetDb } from "../../tests/helpers.js";

let fixture: Awaited<ReturnType<typeof createFixture>>;

beforeEach(async () => {
  await resetDb();
  fixture = await createFixture();
  await receiveStock({
    variantId: fixture.variantId,
    godownId: fixture.mainId,
    quantity: 20,
    userId: fixture.userId,
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("receiveStock", () => {
  it("adds to the level and writes a movement", async () => {
    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(20);

    const movements = await prisma.stockMovement.findMany();
    expect(movements).toHaveLength(1);
    expect(movements[0]?.quantityChange).toBe(20);
    expect(movements[0]?.reason).toBe("RECEIPT");
    expect(movements[0]?.createdById).toBe(fixture.userId);
  });

  it("rejects zero and fractional quantities", async () => {
    const base = {
      variantId: fixture.variantId,
      godownId: fixture.mainId,
      userId: fixture.userId,
    };
    await expect(receiveStock({ ...base, quantity: 0 })).rejects.toThrow();
    await expect(receiveStock({ ...base, quantity: 2.5 })).rejects.toThrow();
  });
});

describe("transferStock", () => {
  it("creates an initiated transfer without changing stock", async () => {
    const transfer = await transferStock({
      variantId: fixture.variantId,
      fromGodownId: fixture.mainId,
      toGodownId: fixture.showroomId,
      quantity: 8,
      userId: fixture.userId,
    });

    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(20);
    expect(await levelOf(fixture.variantId, fixture.showroomId)).toBe(0);
    expect(transfer.status).toBe("INITIATED");
  });

  it("deducts at dispatch and adds destination stock only as receipt is confirmed", async () => {
    const transfer = await transferStock({
      variantId: fixture.variantId,
      fromGodownId: fixture.mainId,
      toGodownId: fixture.showroomId,
      quantity: 8,
      userId: fixture.userId,
    });

    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(20);
    await dispatchTransfer({ transferId: transfer.id, quantity: 8, userId: fixture.userId });
    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(12);
    let rows = await prisma.stockMovement.findMany({ where: { referenceType: "TRANSFER" } });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.referenceId).toBe(String(transfer.id));
    expect(rows[0]?.quantityChange).toBe(-8);
    expect(rows[0]?.createdById).toBe(fixture.userId);

    const partial = await receiveTransfer({ transferId: transfer.id, quantity: 3, userId: fixture.userId, note: "Only three units reached the receiving godown" });
    expect(partial.transfer.status).toBe("PARTIALLY_RECEIVED");
    expect(partial.receipt.discrepancyQuantity).toBe(5);
    expect(await levelOf(fixture.variantId, fixture.showroomId)).toBe(3);
    await expect(receiveTransfer({ transferId: transfer.id, quantity: 5, userId: fixture.userId })).rejects.toThrow("pending discrepancy");
    const request = await prisma.stockRequest.findFirstOrThrow({ where: { transferId: transfer.id } });
    const admin = await prisma.user.create({ data: { name: "Admin", email: "admin-transfer@example.com", passwordHash: "x", roleId: (await prisma.user.findUniqueOrThrow({ where: { id: fixture.userId } })).roleId } });
    const { decideStockRequest } = await import("./stock.service.js");
    await decideStockRequest({ userId: admin.id, requestId: request.id, decision: "REJECT", rejectionReason: "Hold unresolved quantity for supplier confirmation" });

    const complete = await receiveTransfer({ transferId: transfer.id, quantity: 5, userId: fixture.userId });
    expect(complete.transfer.status).toBe("COMPLETED");
    expect(await levelOf(fixture.variantId, fixture.showroomId)).toBe(8);
    rows = await prisma.stockMovement.findMany({ where: { referenceType: "TRANSFER" } });
    expect(rows).toHaveLength(3);
    expect(rows.reduce((sum, row) => sum + row.quantityChange, 0)).toBe(0);
    expect(rows.every((movement) => movement.createdById === fixture.userId)).toBe(true);
  });

  it("refuses dispatch when stock is insufficient without changing anything", async () => {
    const transfer = await transferStock({
        variantId: fixture.variantId,
        fromGodownId: fixture.mainId,
        toGodownId: fixture.showroomId,
        quantity: 30,
        userId: fixture.userId,
      });
    await expect(dispatchTransfer({ transferId: transfer.id, quantity: 30, userId: fixture.userId })).rejects.toThrow("Not enough stock");

    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(20);
    expect(await levelOf(fixture.variantId, fixture.showroomId)).toBe(0);
    expect(await prisma.stockMovement.count()).toBe(1);
  });

  it("rolls back if the destination does not exist", async () => {
    await expect(
      transferStock({
        variantId: fixture.variantId,
        fromGodownId: fixture.mainId,
        toGodownId: 9999,
        quantity: 5,
        userId: fixture.userId,
      }),
    ).rejects.toThrow();

    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(20);
    expect(await prisma.stockMovement.count()).toBe(1);
  });

  it("lets only one of two simultaneous dispatches consume the same stock", async () => {
    const first = await transferStock({
        variantId: fixture.variantId,
        fromGodownId: fixture.mainId,
        toGodownId: fixture.showroomId,
        quantity: 15,
        userId: fixture.userId,
      });
    const second = await transferStock({ variantId: fixture.variantId, fromGodownId: fixture.mainId, toGodownId: fixture.showroomId, quantity: 15, userId: fixture.userId });
    const attempt = (transferId: number) => dispatchTransfer({ transferId, quantity: 15, userId: fixture.userId });

    const results = await Promise.allSettled([attempt(first.id), attempt(second.id)]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(5);
    expect(await levelOf(fixture.variantId, fixture.showroomId)).toBe(0);
    expect(await prisma.stockTransfer.count()).toBe(2);
  });
});

describe("adjustStock", () => {
  it("requires a note", async () => {
    await expect(
      adjustStock({
        variantId: fixture.variantId,
        godownId: fixture.mainId,
        quantityChange: -1,
        reason: "DAMAGE",
        note: "  ",
        userId: fixture.userId,
      }),
    ).rejects.toThrow("note");
  });

  it("will not reduce stock below zero", async () => {
    await expect(
      adjustStock({
        variantId: fixture.variantId,
        godownId: fixture.mainId,
        quantityChange: -25,
        reason: "DAMAGE",
        note: "Water damage",
        userId: fixture.userId,
      }),
    ).rejects.toThrow("Not enough stock");
    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(20);
  });
});
