import { randomUUID } from "node:crypto";
import { prisma } from "../../db.js";
import { AppError } from "../../errors.js";

type ReceiveStockInput = {
  userId: number;
  variantId: number;
  godownId: number;
  quantity: number;
  note?: string;
};

export async function receiveStock(input: ReceiveStockInput) {
  const { userId, variantId, godownId, quantity, note } = input;

  if (!Number.isInteger(variantId) || !Number.isInteger(godownId)) {
    throw new AppError("variantId and godownId must be whole numbers");
  }
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new AppError("Quantity must be a positive whole number");
  }

  return prisma.$transaction(async (tx) => {
    const level = await tx.stockLevel.upsert({
      where: { variantId_godownId: { variantId, godownId } },
      update: { quantity: { increment: quantity } },
      create: { variantId, godownId, quantity },
    });

    const movement = await tx.stockMovement.create({
      data: {
        variantId,
        godownId,
        createdById: userId,
        quantityChange: quantity,
        reason: "RECEIPT",
        ...(note !== undefined ? { note } : {}),
      },
    });

    return { level, movement };
  });
}

type TransferStockInput = {
  userId: number;
  variantId: number;
  fromGodownId: number;
  toGodownId: number;
  quantity: number;
  note?: string;
};

export async function transferStock(input: TransferStockInput) {
  const { userId, variantId, fromGodownId, toGodownId, quantity, note } = input;

  if (
    !Number.isInteger(variantId) ||
    !Number.isInteger(fromGodownId) ||
    !Number.isInteger(toGodownId)
  ) {
    throw new AppError(
      "variantId, fromGodownId and toGodownId must be whole numbers",
    );
  }
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new AppError("Quantity must be a positive whole number");
  }
  if (fromGodownId === toGodownId) {
    throw new AppError("Source and destination must be different godowns");
  }

  return prisma.$transaction(async (tx) => {
    // Take stock out only if enough is available (one atomic command).
    const taken = await tx.stockLevel.updateMany({
      where: { variantId, godownId: fromGodownId, quantity: { gte: quantity } },
      data: { quantity: { decrement: quantity } },
    });

    if (taken.count === 0) {
      const current = await tx.stockLevel.findUnique({
        where: { variantId_godownId: { variantId, godownId: fromGodownId } },
      });
      const available = current?.quantity ?? 0;
      throw new AppError(
        `Not enough stock. Only ${available} available in the source godown`,
        409,
      );
    }

    // Add stock to the destination.
    await tx.stockLevel.upsert({
      where: { variantId_godownId: { variantId, godownId: toGodownId } },
      update: { quantity: { increment: quantity } },
      create: { variantId, godownId: toGodownId, quantity },
    });

    // Link both history rows with one transfer ID.
    const transferId = randomUUID();

    await tx.stockMovement.createMany({
      data: [
        {
          variantId,
          godownId: fromGodownId,
          createdById: userId,
          quantityChange: -quantity,
          reason: "TRANSFER_OUT",
          ...(note !== undefined ? { note } : {}),
          referenceType: "TRANSFER",
          referenceId: transferId,
        },
        {
          variantId,
          godownId: toGodownId,
          createdById: userId,
          quantityChange: quantity,
          reason: "TRANSFER_IN",
          ...(note !== undefined ? { note } : {}),
          referenceType: "TRANSFER",
          referenceId: transferId,
        },
      ],
    });

    return { transferId, variantId, fromGodownId, toGodownId, quantity };
  });
}

type AdjustStockInput = {
  userId: number;
  variantId: number;
  godownId: number;
  quantityChange: number;
  reason: "ADJUSTMENT" | "DAMAGE";
  note: string;
};

export async function adjustStock(input: AdjustStockInput) {
  const { userId, variantId, godownId, quantityChange, reason, note } = input;

  if (!Number.isInteger(variantId) || !Number.isInteger(godownId)) {
    throw new AppError("variantId and godownId must be whole numbers");
  }
  if (!Number.isInteger(quantityChange) || quantityChange === 0) {
    throw new AppError("quantityChange must be a whole number and not zero");
  }
  if (reason !== "ADJUSTMENT" && reason !== "DAMAGE") {
    throw new AppError("reason must be ADJUSTMENT or DAMAGE");
  }
  if (reason === "DAMAGE" && quantityChange > 0) {
    throw new AppError("Damaged stock must reduce the quantity");
  }
  if (!note || note.trim() === "") {
    throw new AppError("A note explaining the adjustment is required");
  }

  return prisma.$transaction(async (tx) => {
    if (quantityChange < 0) {
      const amount = -quantityChange;

      const taken = await tx.stockLevel.updateMany({
        where: { variantId, godownId, quantity: { gte: amount } },
        data: { quantity: { decrement: amount } },
      });

      if (taken.count === 0) {
        const current = await tx.stockLevel.findUnique({
          where: { variantId_godownId: { variantId, godownId } },
        });
        throw new AppError(
          `Not enough stock. Only ${current?.quantity ?? 0} in this godown`,
          409,
        );
      }
    } else {
      await tx.stockLevel.upsert({
        where: { variantId_godownId: { variantId, godownId } },
        update: { quantity: { increment: quantityChange } },
        create: { variantId, godownId, quantity: quantityChange },
      });
    }

    return tx.stockMovement.create({
      data: {
        variantId,
        godownId,
        createdById: userId,
        quantityChange,
        reason,
        note: note.trim(),
      },
    });
  });
}
