import { prisma } from "../../db.js";
import { AppError } from "../../errors.js";

type ReceiveStockInput = {
  variantId: number;
  godownId: number;
  quantity: number;
  note?: string;
};

export async function receiveStock(input: ReceiveStockInput) {
  const { variantId, godownId, quantity, note } = input;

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
        quantityChange: quantity,
        reason: "RECEIPT",
        ...(note !== undefined ? { note } : {}),
      },
    });

    return { level, movement };
  });
}
