import { z } from "zod";

const money = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,2})?$/, "Enter an amount like 850 or 850.50");

export const variantInputSchema = z.object({
  sku: z.string().trim().min(1).max(60).transform((sku) => sku.toUpperCase()).optional(),
  colour: z.string().trim().min(1).max(60).optional(),
  size: z.string().trim().min(1).max(60).optional(),
  listPrice: money.optional(),
  purchasePrice: money.optional(),
  reorderLevel: z.number().int().min(0).optional(),
});

export const createProductSchema = z.object({
  name: z.string().trim().min(1, "Product name is required").max(120),
  description: z.string().trim().max(2000).optional(),
  brandId: z.number().int().positive("Choose a brand"),
  categoryId: z.number().int().positive("Choose a category"),
  variants: z.array(variantInputSchema).min(1, "Add at least one variant").max(100),
});

export const addVariantsSchema = z.object({
  variants: z.array(variantInputSchema).min(1, "Add at least one variant").max(100),
});
