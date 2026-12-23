import { z } from "zod";

export const supplierSchema = z.object({
  name: z.string().trim().min(1).max(160),
  address: z.string().trim().max(500).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  email: z.email().trim().max(254).nullable().optional(),
  gstin: z.string().trim().toUpperCase().regex(/^[0-9A-Z]{15}$/).nullable().optional(),
});

export const sellingPrice = z.string().trim().regex(/^\d{1,10}(\.\d{1,2})?$/, "Enter a selling price in rupees").refine(value => Number(value) > 0, "Selling price must be above zero");

export const invoiceSchema = z.object({
  supplierId: z.number().int().positive(),
  invoiceNumber: z.string().trim().min(1).max(100),
  invoiceDate: z.string().date().optional(),
  destinationGodownId: z.number().int().positive(),
  note: z.string().trim().max(1000).optional(),
  subtotal: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
  taxTotal: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
  discountTotal: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
  invoiceTotal: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
  lines: z.array(z.object({
    lineType: z.enum(["STOCK", "CHARGE"]).default("STOCK"),
    variantId: z.number().int().positive().optional(),
    description: z.string().trim().max(500).optional(),
    supplierProductCode: z.string().trim().max(120).optional(),
    invoiceQuantity: z.number().int().nonnegative().default(0),
    sellingPrice: sellingPrice.optional(),
    unitCost: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
    lineSubtotal: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
    taxRate: z.string().regex(/^\d+(\.\d{1,4})?$/).optional(),
    taxAmount: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
    discountAmount: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
    lineTotal: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
  }).superRefine((line, context) => {
    if (line.lineType === "STOCK" && (!line.variantId || line.invoiceQuantity <= 0)) context.addIssue({ code: "custom", message: "Stock lines need a matched variant and positive invoice quantity" });
    if (line.lineType === "CHARGE" && line.sellingPrice) context.addIssue({code:"custom",message:"Charges cannot have a selling price"});
    if (line.lineType === "CHARGE" && line.variantId !== undefined) context.addIssue({ code: "custom", message: "Non-stock charges cannot be linked to a stock variant" });
    if (line.lineType === "CHARGE" && !line.description?.trim()) context.addIssue({ code: "custom", message: "Non-stock charges need a description" });
  })).min(1).max(500),
});

export const goodsReceiptSchema = z.object({
  draft: z.boolean().optional(),
  correctionOfId: z.number().int().positive().optional(),
  godownId: z.number().int().positive(),
  note: z.string().trim().max(1000).optional(),
  lines: z.array(z.object({
    invoiceLineId: z.number().int().positive(),
    usableQty: z.number().int().nonnegative().optional(),
    physicallyReceivedQty: z.number().int().nonnegative().optional(),
    damagedQty: z.number().int().nonnegative().default(0),
    rejectedQty: z.number().int().nonnegative().default(0),
    note: z.string().trim().max(500).optional(),
  })).min(1).max(500),
});

export const goodsReceiptDecisionSchema = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("APPROVE"),
    prices: z.array(z.object({ invoiceLineId: z.number().int().positive(), sellingPrice })).max(500).optional(),
    links: z.array(z.object({
    invoiceLineId: z.number().int().positive(), variantId: z.number().int().positive(),
  })).max(500).optional() }),
  z.object({ decision: z.enum(["RETURN","REJECT"]), rejectionReason: z.string().trim().min(1).max(500) }),
]);

export const invoiceClosureSchema = z.object({
  reason: z.string().trim().min(1).max(1000),
  resolutionType: z.enum(["CREDIT_NOTE", "SHORTAGE_WRITTEN_OFF", "OTHER"]).default("OTHER"),
  creditNoteNumber: z.string().trim().max(100).optional(),
  creditAmount: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
});
