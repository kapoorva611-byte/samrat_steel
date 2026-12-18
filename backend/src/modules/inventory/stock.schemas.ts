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

export const adjustmentSchema = z.object({
  variantId: z.number().int().positive(),
  godownId: z.number().int().positive(),
  quantityChange: z.number().int().refine((value) => value !== 0, {
    message: "quantityChange must not be zero",
  }),
  reason: z.enum(["ADJUSTMENT", "DAMAGE"]),
  note: z.string().trim().min(1, "A note explaining the adjustment is required"),
});
