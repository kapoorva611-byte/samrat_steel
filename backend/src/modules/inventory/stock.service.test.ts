import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../../db.js";
import { adjustStock, receiveStock, transferStock } from "./stock.service.js";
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
  it("moves stock and keeps the total the same", async () => {
    await transferStock({
      variantId: fixture.variantId,
      fromGodownId: fixture.mainId,
      toGodownId: fixture.showroomId,
      quantity: 8,
      userId: fixture.userId,
    });

    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(12);
    expect(await levelOf(fixture.variantId, fixture.showroomId)).toBe(8);
  });

  it("writes two linked movements", async () => {
    await transferStock({
      variantId: fixture.variantId,
      fromGodownId: fixture.mainId,
      toGodownId: fixture.showroomId,
      quantity: 8,
      userId: fixture.userId,
    });

    const rows = await prisma.stockMovement.findMany({
      where: { referenceType: "TRANSFER" },
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]?.referenceId).toBe(rows[1]?.referenceId);
    expect(rows[0]!.quantityChange + rows[1]!.quantityChange).toBe(0);
  });

  it("refuses when stock is insufficient without changing anything", async () => {
    await expect(
      transferStock({
        variantId: fixture.variantId,
        fromGodownId: fixture.mainId,
        toGodownId: fixture.showroomId,
        quantity: 30,
        userId: fixture.userId,
      }),
    ).rejects.toThrow("Not enough stock");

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

  it("lets only one of two simultaneous transfers win", async () => {
    const attempt = () =>
      transferStock({
        variantId: fixture.variantId,
        fromGodownId: fixture.mainId,
        toGodownId: fixture.showroomId,
        quantity: 15,
        userId: fixture.userId,
      });

    const results = await Promise.allSettled([attempt(), attempt()]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect(await levelOf(fixture.variantId, fixture.mainId)).toBe(5);
    expect(await levelOf(fixture.variantId, fixture.showroomId)).toBe(15);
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
