import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../db.js";
import { AppError } from "../../errors.js";

// Every physical reduction competes for the same unreserved stock.
export async function takeAvailable(tx:Prisma.TransactionClient,variantId:number,godownId:number,units:number) {
 const [level]=await tx.$queryRaw<{quantity:number}[]>`
   UPDATE stock_levels SET quantity=quantity-${units}::int,"updatedAt"=now()
   WHERE "variantId"=${variantId} AND "godownId"=${godownId} AND quantity-reserved>=${units}
   RETURNING quantity`;
 return level;
}

type ReceiveStockInput = {
  requestId?: string;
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
    // Serialise retries for the same employee and form submission.
    if (input.requestId) {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(${userId}::int, hashtext(${input.requestId}))`;
      const prior = await tx.stockMovement.findFirst({
        where: { createdById: userId, referenceType: "MANUAL_RECEIPT", referenceId: input.requestId },
      });
      if (prior) {
        if (prior.variantId !== variantId || prior.godownId !== godownId || prior.quantityChange !== quantity || prior.note !== (note ?? null))
          throw new AppError("This receipt has already been submitted",409);
        const level = await tx.stockLevel.findUniqueOrThrow({ where:{ variantId_godownId:{variantId,godownId} } });
        return { level, movement:prior };
      }
    }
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
        ...(input.requestId && { referenceType: "MANUAL_RECEIPT", referenceId: input.requestId }),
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
    const godowns = await tx.godown.findMany({
      where: { id: { in: [fromGodownId, toGodownId] }, isActive: true },
      select: { id: true },
    });
    if (godowns.length !== 2) throw new AppError("Both godowns must exist and be active");
    const transfer = await tx.stockTransfer.create({
      data: {
        variantId,
        fromGodownId,
        toGodownId,
        quantity,
        requestedById: userId,
        ...(note !== undefined ? { note } : {}),
      },
      include: { fromGodown: true, toGodown: true },
    });
    return transfer;
  });
}

export async function dispatchTransfer(input: { userId: number; transferId: number; quantity: number; note?: string }) {
  const { userId, transferId, quantity, note } = input;
  if (!Number.isSafeInteger(transferId) || transferId <= 0) throw new AppError("Invalid transfer id");
  if (!Number.isInteger(quantity) || quantity <= 0) throw new AppError("Dispatched quantity must be a positive whole number");
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "stock_transfers" WHERE "id" = ${transferId} FOR UPDATE`;
    const transfer = await tx.stockTransfer.findUnique({ where: { id: transferId } });
    if (!transfer) throw new AppError("Transfer not found", 404);
    if (transfer.status !== "INITIATED") throw new AppError("This transfer has already been dispatched", 409);
    if (quantity !== transfer.quantity) throw new AppError("Dispatch the full requested quantity; split partial loads into separate transfers");
    const taken=await takeAvailable(tx,transfer.variantId,transfer.fromGodownId,quantity);
    if (!taken) {
      const current = await tx.stockLevel.findUnique({ where: { variantId_godownId: { variantId: transfer.variantId, godownId: transfer.fromGodownId } } });
      throw new AppError(`Not enough stock. Only ${(current?.quantity ?? 0)-(current?.reserved??0)} available in the source godown`, 409);
    }
    await tx.stockMovement.create({ data: {
      variantId: transfer.variantId, godownId: transfer.fromGodownId, createdById: userId,
      quantityChange: -quantity, reason: "TRANSFER_OUT", note: note?.trim() || transfer.note,
      referenceType: "TRANSFER", referenceId: String(transfer.id),
    } });
    return tx.stockTransfer.update({ where: { id: transferId }, data: {
      dispatchedQuantity: quantity, dispatchedById: userId, dispatchedAt: new Date(),
      dispatchNote: note?.trim() || null, status: "IN_TRANSIT",
    }, include: { fromGodown: true, toGodown: true } });
  });
}

export async function receiveTransfer(input: {
  userId: number;
  transferId: number;
  quantity: number;
  note?: string;
}) {
  const { userId, transferId, quantity, note } = input;
  if (!Number.isSafeInteger(transferId) || transferId <= 0) throw new AppError("Invalid transfer id");
  if (!Number.isInteger(quantity) || quantity <= 0) throw new AppError("Received quantity must be a positive whole number");

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "stock_transfers" WHERE "id" = ${transferId} FOR UPDATE`;
    const transfer = await tx.stockTransfer.findUnique({ where: { id: transferId } });
    if (!transfer) throw new AppError("Transfer not found", 404);
    if (transfer.status === "INITIATED") throw new AppError("Transfer must be dispatched before receipt", 409);
    if (transfer.status === "COMPLETED") throw new AppError("This transfer is already complete", 409);
    const outstanding = transfer.dispatchedQuantity - transfer.receivedQuantity - transfer.writtenOffQuantity;
    const pendingDiscrepancy = await tx.stockRequest.findFirst({ where: { transferId, status: "PENDING" }, select: { id: true } });
    if (pendingDiscrepancy) throw new AppError("This transfer has a pending discrepancy for admin review", 409);
    if (quantity > outstanding) {
      throw new AppError(`Cannot receive more than the ${outstanding} units still in transit`);
    }
    const discrepancyQuantity = outstanding - quantity;
    if (discrepancyQuantity > 0 && !note?.trim()) {
      throw new AppError("Explain the transfer quantity discrepancy in the receipt note");
    }

    const receivedQuantity = transfer.receivedQuantity + quantity;
    const complete = receivedQuantity + transfer.writtenOffQuantity === transfer.dispatchedQuantity;
    await tx.stockLevel.upsert({
      where: { variantId_godownId: { variantId: transfer.variantId, godownId: transfer.toGodownId } },
      update: { quantity: { increment: quantity } },
      create: { variantId: transfer.variantId, godownId: transfer.toGodownId, quantity },
    });
    const receipt = await tx.stockTransferReceipt.create({
      data: { transferId, quantity, receivedById: userId, discrepancyQuantity, ...(discrepancyQuantity > 0 ? { discrepancyNote: note!.trim() } : {}), ...(note ? { note: note.trim() } : {}) },
    });
    await tx.stockMovement.create({
      data: {
        variantId: transfer.variantId,
        godownId: transfer.toGodownId,
        createdById: userId,
        quantityChange: quantity,
        reason: "TRANSFER_IN",
        ...(note ? { note: note.trim() } : {}),
        referenceType: "TRANSFER",
        referenceId: String(transferId),
      },
    });
    if (discrepancyQuantity > 0) {
      await tx.stockRequest.create({ data: {
        type: "DISCREPANCY", status: "PENDING", variantId: transfer.variantId, godownId: transfer.toGodownId,
        quantity: discrepancyQuantity, reasonText: "Transfer receipt shortfall", discrepancyReason: "MISSING",
        transferId, note: note!.trim(), requestedById: userId,
      } });
    }
    const updated = await tx.stockTransfer.update({
      where: { id: transferId },
      data: {
        receivedQuantity,
        status: complete ? "COMPLETED" : "PARTIALLY_RECEIVED",
        ...(complete ? { completedAt: new Date() } : {}),
      },
      include: { fromGodown: true, toGodown: true, receipts: { orderBy: { receivedAt: "asc" } } },
    });
    return { transfer: updated, receipt };
  });
}

export type StockRequestInput = {
  userId: number;
  variantId: number;
  godownId: number;
  quantity: number;
  reasonText: string;
  discrepancyReason?: "DAMAGE" | "MISSING" | "COUNT_MISMATCH" | "OTHER";
  transferId?: number;
  note: string;
  type: "ADDITION" | "DISCREPANCY";
};

export async function submitStockRequest(input: StockRequestInput) {
  const { userId, variantId, godownId, quantity, reasonText, discrepancyReason, transferId, note, type } = input;
  if (!Number.isSafeInteger(variantId) || variantId <= 0 || !Number.isSafeInteger(godownId) || godownId <= 0) {
    throw new AppError("variantId and godownId must be positive whole numbers");
  }
  if (!Number.isInteger(quantity) || quantity <= 0) throw new AppError("Quantity must be a positive whole number");
  if (!reasonText.trim() || !note.trim()) throw new AppError("A reason and notes are required");
  if (type === "DISCREPANCY" && !discrepancyReason) throw new AppError("Choose a discrepancy reason");
  if (transferId !== undefined) {
    if (type !== "DISCREPANCY" || discrepancyReason !== "MISSING") {
      throw new AppError("Only missing items can be reported against an in-transit transfer");
    }
    const transfer = await prisma.stockTransfer.findUnique({ where: { id: transferId } });
    if (!transfer || transfer.variantId !== variantId || transfer.toGodownId !== godownId || transfer.status === "COMPLETED" || transfer.status === "INITIATED") {
      throw new AppError("Choose an open transfer for this variant and destination");
    }
    const outstanding = transfer.dispatchedQuantity - transfer.receivedQuantity - transfer.writtenOffQuantity;
    if (quantity > outstanding) throw new AppError(`Only ${outstanding} units remain unresolved on this transfer`);
  }

  return prisma.stockRequest.create({
    data: {
      type,
      variantId,
      godownId,
      quantity,
      reasonText: reasonText.trim(),
      ...(discrepancyReason ? { discrepancyReason } : {}),
      ...(transferId !== undefined ? { transferId } : {}),
      note: note.trim(),
      requestedById: userId,
    },
    include: {
      variant: { include: { product: true } },
      godown: true,
      requestedBy: { select: { id: true, name: true } },
    },
  });
}

export async function submitCustomerReturn(input: {
  userId: number;
  variantId: number;
  godownId: number;
  usableQuantity: number;
  damagedQuantity: number;
  reasonText: string;
  note?: string;
  salesLineId?: number;
},db:Prisma.TransactionClient=prisma) {
  if (!Number.isSafeInteger(input.variantId) || input.variantId <= 0 || !Number.isSafeInteger(input.godownId) || input.godownId <= 0) {
    throw new AppError("variantId and godownId must be positive whole numbers");
  }
  if (!Number.isInteger(input.usableQuantity) || input.usableQuantity < 0 || !Number.isInteger(input.damagedQuantity) || input.damagedQuantity < 0 || input.usableQuantity + input.damagedQuantity <= 0) {
    throw new AppError("A customer return must include at least one usable or damaged unit");
  }
  if (!input.reasonText.trim()) throw new AppError("A return reason is required");
  const variant = await db.productVariant.findUnique({ where: { id: input.variantId }, select: { id: true } });
  if (!variant) throw new AppError("Variant not found", 404);
  return db.stockRequest.create({
    data: {
      ...(input.salesLineId && {salesLineId:input.salesLineId}),type: "ADDITION", source: "CUSTOMER_RETURN", variantId: input.variantId, godownId: input.godownId,
      quantity: input.usableQuantity, damagedQuantity: input.damagedQuantity, reasonText: input.reasonText.trim(),
      note: input.note?.trim() ?? "", requestedById: input.userId,
    },
    include: { variant: { include: { product: true } }, godown: true, requestedBy: { select: { id: true, name: true } } },
  });
}

export async function decideStockRequest(input: {
  userId: number;
  requestId: number;
  decision: "APPROVE" | "REJECT";
  approvedQuantity?: number;
  rejectionReason?: string;
}) {
  const { userId, requestId, decision, approvedQuantity, rejectionReason } = input;
  if (!Number.isSafeInteger(requestId) || requestId <= 0) throw new AppError("Invalid request id");
  if (decision === "REJECT" && !rejectionReason?.trim()) throw new AppError("A rejection reason is required");

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM stock_requests WHERE id=${requestId} FOR UPDATE`;
    const request = await tx.stockRequest.findUnique({ where: { id: requestId } });
    if (!request) throw new AppError("Stock request not found", 404);
    if (request.status !== "PENDING") throw new AppError("This request has already been decided", 409);
    if (request.requestedById === userId) throw new AppError("You cannot approve your own stock request", 403);
    if (decision === "APPROVE" && request.transferId !== null) {
      await tx.$queryRaw`SELECT "id" FROM "stock_transfers" WHERE "id" = ${request.transferId} FOR UPDATE`;
    }

    if (decision === "REJECT") {
      const changed = await tx.stockRequest.updateMany({
        where: { id: requestId, status: "PENDING" },
        data: { status: "REJECTED", decidedById: userId, decidedAt: new Date(), rejectionReason: rejectionReason!.trim() },
      });
      if (changed.count !== 1) throw new AppError("This request has already been decided", 409);
      return tx.stockRequest.findUniqueOrThrow({
        where: { id: requestId },
        include: { variant: { include: { product: true } }, godown: true, requestedBy: { select: { id: true, name: true } }, decidedBy: { select: { id: true, name: true } } },
      });
    }

    const isCustomerReturn = request.source === "CUSTOMER_RETURN";
    const amount = approvedQuantity ?? request.quantity;
    if (!Number.isInteger(amount) || amount < (isCustomerReturn ? 0 : 1) || amount > request.quantity) {
      throw new AppError("Approved quantity must be within the requested usable quantity");
    }
    const changed = await tx.stockRequest.updateMany({
      where: { id: requestId, status: "PENDING" },
      data: { status: "APPROVED", decidedById: userId, decidedAt: new Date(), approvedQuantity: amount },
    });
    if (changed.count !== 1) throw new AppError("This request has already been decided", 409);

    await tx.$queryRaw`SELECT quantity FROM stock_levels WHERE "variantId"=${request.variantId} AND "godownId"=${request.godownId} FOR UPDATE`;
    const current = await tx.stockLevel.findUnique({
      where: { variantId_godownId: { variantId: request.variantId, godownId: request.godownId } },
    });
    const before = current?.quantity ?? 0;
    let after = before;
    if (request.type === "ADDITION" && amount > 0) {
      await tx.stockLevel.upsert({
        where: { variantId_godownId: { variantId: request.variantId, godownId: request.godownId } },
        update: { quantity: { increment: amount } },
        create: { variantId: request.variantId, godownId: request.godownId, quantity: amount },
      });
      after = before + amount;
    } else if (request.transferId !== null) {
      if (request.discrepancyReason !== "MISSING") {
        throw new AppError("Only missing transfer quantity can be reconciled against a transfer");
      }
      const transfer = await tx.stockTransfer.findUnique({ where: { id: request.transferId } });
      if (!transfer || transfer.variantId !== request.variantId || transfer.toGodownId !== request.godownId) {
        throw new AppError("The linked transfer no longer matches this request", 409);
      }
      const outstanding = transfer.dispatchedQuantity - transfer.receivedQuantity - transfer.writtenOffQuantity;
      if (amount > outstanding) throw new AppError(`Only ${outstanding} units remain unresolved on this transfer`, 409);
      const writtenOffQuantity = transfer.writtenOffQuantity + amount;
      const complete = transfer.receivedQuantity + writtenOffQuantity === transfer.dispatchedQuantity;
      await tx.stockTransfer.update({
        where: { id: transfer.id },
        data: {
          writtenOffQuantity,
          status: complete ? "COMPLETED" : transfer.receivedQuantity > 0 ? "PARTIALLY_RECEIVED" : "IN_TRANSIT",
          ...(complete ? { completedAt: new Date() } : {}),
        },
      });
    } else {
      const reduced=await takeAvailable(tx,request.variantId,request.godownId,amount);
      if(!reduced) throw new AppError(`Cannot approve: only ${before-(current?.reserved??0)} units are available in the godown`,409);
      after=reduced.quantity;
    }
    await tx.stockRequest.update({ where: { id: requestId }, data: { stockBefore: before, stockAfter: after } });
    if (request.transferId === null && amount > 0) await tx.stockMovement.create({
      data: {
        variantId: request.variantId,
        godownId: request.godownId,
        createdById: userId,
        quantityChange: request.type === "ADDITION" ? amount : -amount,
        reason: request.salesLineId ? "RETURN" : request.type === "ADDITION" ? "RECEIPT" : request.discrepancyReason === "DAMAGE" ? "DAMAGE" : "ADJUSTMENT",
        note: `${request.reasonText}: ${request.note}`,
        referenceType: "STOCK_REQUEST",
        referenceId: String(request.id),
      },
    });

    return tx.stockRequest.findUniqueOrThrow({
      where: { id: requestId },
      include: { variant: { include: { product: true } }, godown: true, requestedBy: { select: { id: true, name: true } }, decidedBy: { select: { id: true, name: true } } },
    });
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
  return prisma.$transaction(tx => adjustInTransaction(tx, input));
}

export async function adjustInTransaction(tx: Prisma.TransactionClient, input: AdjustStockInput, referenceId?: string) {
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

  if (quantityChange < 0) {
    const amount = -quantityChange;

    const taken=await takeAvailable(tx,variantId,godownId,amount);
    if (!taken) {
      const current = await tx.stockLevel.findUnique({
        where: { variantId_godownId: { variantId, godownId } },
      });
      throw new AppError(
        `Not enough stock. Only ${(current?.quantity ?? 0)-(current?.reserved??0)} in this godown`,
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
      ...(referenceId && { referenceId, referenceType: "STOCK_IMPORT" }),
    },
  });
}
