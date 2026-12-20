import { z } from "zod";

export const receiptSchema = z.object({
  variantId: z.number().int().positive(),
  godownId: z.number().int().positive(),
  quantity: z.number().int().positive("Quantity must be a positive whole number"),
  note: z.string().trim().optional(),
});

export const transferSchema = z.object({
  variantId: z.number().int().positive(),
  fromGodownId: z.number().int().positive(),
  toGodownId: z.number().int().positive(),
  quantity: z.number().int().positive("Quantity must be a positive whole number"),
  note: z.string().trim().optional(),
});

export const transferReceiptSchema = z.object({
  quantity: z.number().int().positive("Received quantity must be a positive whole number"),
  note: z.string().trim().max(500).optional(),
});

export const transferDispatchSchema = z.object({
  quantity: z.number().int().positive(),
  note: z.string().trim().max(500).optional(),
});

export const stockAdditionRequestSchema = z.object({
  variantId: z.number().int().positive(),
  godownId: z.number().int().positive(),
  quantity: z.number().int().positive("Quantity must be a positive whole number"),
  reasonText: z.string().trim().min(1).max(200),
  note: z.string().trim().min(1, "Explain what was physically counted").max(1000),
});

export const customerReturnSchema = z.object({
  variantId: z.number().int().positive(),
  godownId: z.number().int().positive().optional(),
  usableQuantity: z.number().int().nonnegative(),
  damagedQuantity: z.number().int().nonnegative(),
  reasonText: z.string().trim().min(1).max(200),
  note: z.string().trim().max(1000).optional(),
}).refine((data) => data.usableQuantity + data.damagedQuantity > 0, "A return must include usable or damaged units");

export const stockDiscrepancyRequestSchema = z.object({
  variantId: z.number().int().positive(),
  godownId: z.number().int().positive(),
  quantity: z.number().int().positive("Quantity must be a positive whole number"),
  discrepancyReason: z.enum(["DAMAGE", "MISSING", "COUNT_MISMATCH", "OTHER"]),
  reasonText: z.string().trim().min(1).max(200),
  note: z.string().trim().min(1, "Explain the discrepancy").max(1000),
});

export const stockRequestDecisionSchema = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("APPROVE"), approvedQuantity: z.number().int().nonnegative().optional() }),
  z.object({ decision: z.literal("REJECT"), rejectionReason: z.string().trim().min(1).max(500) }),
]);

export const adjustmentSchema = z.object({
  variantId: z.number().int().positive(),
  godownId: z.number().int().positive(),
  quantityChange: z.number().int().refine((value) => value !== 0, {
    message: "quantityChange must not be zero",
  }),
  reason: z.enum(["ADJUSTMENT", "DAMAGE"]),
  note: z.string().trim().min(1, "A note explaining the adjustment is required"),
});
