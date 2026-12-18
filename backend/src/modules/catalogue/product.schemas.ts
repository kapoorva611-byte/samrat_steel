import { z } from "zod";

const productVariantCreateSchema = z.object({
  sku: z.string().trim().min(1, "Variant SKU is required"),
  colour: z.string().trim().nullable().optional(),
  size: z.string().trim().nullable().optional(),
  listPrice: z.number().finite().nonnegative(),
  reorderLevel: z.number().int().nonnegative().optional(),
  purchasePrice: z.number().finite().nonnegative().optional(),
});

export const productCreateSchema = z.object({
  name: z.string().trim().min(1, "Product name is required"),
  description: z.string().trim().nullable().optional(),
  brandId: z.number().int().positive(),
  categoryId: z.number().int().positive(),
  variants: z.array(productVariantCreateSchema).min(1, "A product needs at least one variant"),
});
