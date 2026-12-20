import { z } from "zod";

export const supplierSchema = z.object({ name: z.string().trim().min(1).max(160) });

export const invoiceSchema = z.object({
  supplierId: z.number().int().positive(),
  invoiceNumber: z.string().trim().min(1).max(100),
  invoiceDate: z.string().date().optional(),
  note: z.string().trim().max(1000).optional(),
  lines: z.array(z.object({
    variantId: z.number().int().positive(),
    invoiceQuantity: z.number().int().positive(),
    unitCost: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
  })).min(1).max(500),
});

export const goodsReceiptSchema = z.object({
  godownId: z.number().int().positive(),
  note: z.string().trim().max(1000).optional(),
  lines: z.array(z.object({
    invoiceLineId: z.number().int().positive(),
    physicallyReceivedQty: z.number().int().positive(),
    shortageQty: z.number().int().nonnegative().default(0),
    damagedQty: z.number().int().nonnegative().default(0),
    rejectedQty: z.number().int().nonnegative().default(0),
    note: z.string().trim().max(500).optional(),
  }).refine((line) => line.damagedQty + line.rejectedQty <= line.physicallyReceivedQty, "Damaged and rejected quantities cannot exceed the physically counted quantity")).min(1).max(500),
});

export const goodsReceiptDecisionSchema = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("APPROVE") }),
  z.object({ decision: z.literal("REJECT"), rejectionReason: z.string().trim().min(1).max(500) }),
]);

export const invoiceClosureSchema = z.object({ reason: z.string().trim().min(1).max(1000) });
