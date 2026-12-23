import { z } from "zod";

const money = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, "Enter an amount like 850 or 850.50");

const hexColour = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, "Colour must look like #aabbcc")
  .transform((s) => s.toLowerCase());

const mm = z.number().int().positive().max(20000);
const text = (max: number) => z.string().trim().min(1).max(max);

// Sizes in millimetres, exactly as the catalogue prints them. Unknown keys are refused.
export const dimensionsSchema = z
  .object({
    height: mm.optional(),
    width: mm.optional(),
    depth: mm.optional(),
    length: mm.optional(),
    diameter: mm.optional(),
    seatHeight: mm.optional(),
  })
  .strict();

// A free list of label/value pairs, for example { label: "Shoe capacity", value: "12 pairs" }
export const specificationsSchema = z
  .array(z.object({ label: text(60), value: text(200) }))
  .max(30);

export const variantInputSchema = z.object({
  sku: z.string().trim().max(60).nullish().transform(s => s?.toUpperCase() || undefined),
  colourCode: text(30).optional(),
  colour: text(60).optional(),
  size: text(60).optional(),
  swatchHex: hexColour.optional(),
  dimensions: dimensionsSchema.optional(),
  specifications: specificationsSchema.optional(),
  listPrice: money.optional(),
  purchasePrice: money.optional(),
  reorderLevel: z.number().int().min(0).optional(),
  rememberColour: z.boolean().optional(),
});

export const createProductSchema = z.object({
  name: z.string().trim().min(1, "Product name is required").max(120),
  description: z.string().trim().max(2000).optional(),
  brandId: z.number().int().positive("Choose a brand"),
  categoryId: z.number().int().positive("Choose a category"),
  modelCode: text(60).optional(),
  series: text(80).optional(),
  dimensions: dimensionsSchema.optional(),
  specifications: specificationsSchema.optional(),
  variants: z.array(variantInputSchema).max(100).transform(rows => rows.length ? rows : [{} as VariantInput]),
});

export const addVariantsSchema = z.object({
  variants: z.array(variantInputSchema).min(1, "Add at least one variant").max(100),
});

// null means "clear this field"
export const updateProductSchema = z.object({
  name: z.string().trim().min(1, "Product name is required").max(120).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  brandId: z.number().int().positive().optional(),
  categoryId: z.number().int().positive().optional(),
  modelCode: text(60).nullable().optional(),
  series: text(80).nullable().optional(),
  dimensions: dimensionsSchema.nullable().optional(),
  specifications: specificationsSchema.nullable().optional(),
  isActive: z.boolean().optional(),
  isPublished: z.boolean().optional(),
});

export const updateVariantSchema = z.object({
  colourCode: text(30).nullable().optional(),
  colour: text(60).nullable().optional(),
  size: text(60).nullable().optional(),
  swatchHex: hexColour.nullable().optional(),
  dimensions: dimensionsSchema.nullable().optional(),
  specifications: specificationsSchema.nullable().optional(),
  listPrice: money.nullable().optional(),
  reorderLevel: z.number().int().min(0).optional(),
  manufacturerAvailability: z.enum(["UNCONFIRMED", "AVAILABLE", "AVAILABLE_ON_REQUEST", "DISCONTINUED"]).optional(),
  isActive: z.boolean().optional(),
});

export const brandColourSchema = z.object({
  shortCode: text(20).nullable().optional(),
  name: text(80).nullable().optional(),
  swatchHex: hexColour.nullable().optional(),
  sourceNote: text(200).nullable().optional(),
});

export type VariantInput = z.infer<typeof variantInputSchema>;
export type CreateProductInput = z.infer<typeof createProductSchema>;
