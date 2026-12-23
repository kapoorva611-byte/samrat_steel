import { Router } from "express";
import { prisma } from "../../db.js";
import { Prisma } from "../../generated/prisma/client.js";
import { AppError } from "../../errors.js";
import { canSetPrices, requirePermission } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { assertDistinctOptions } from "./products.routes.js";
import { updateVariantSchema } from "./product.schemas.js";

export const variantsRouter = Router();

variantsRouter.patch("/:id", requirePermission("catalogue.manage"), validateBody(updateVariantSchema), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new AppError("Invalid variant id");

  const b = req.body as ReturnType<typeof updateVariantSchema.parse>;
  if (b.listPrice !== undefined && !canSetPrices(req.user!)) throw new AppError("Only Admin can set prices",403);
  if (Object.keys(b).length === 0) throw new AppError("Nothing to update");

  const current = await prisma.productVariant.findUnique({
    where: { id },
    include: { product: { include: { variants: true } } },
  });
  if (!current) throw new AppError("Variant not found", 404);

  // The colour and size may not now match another variant of the same product
  if (b.colourCode !== undefined || b.colour !== undefined || b.size !== undefined) {
    const next = {
      colourCode: b.colourCode === undefined ? current.colourCode : b.colourCode,
      colour: b.colour === undefined ? current.colour : b.colour,
      size: b.size === undefined ? current.size : b.size,
    };
    assertDistinctOptions([next], current.product.variants.filter((v) => v.id !== id));
  }

  // A variant that still has stock cannot be switched off
  if (b.isActive === false) {
    const withStock = await prisma.stockLevel.count({ where: { variantId: id, quantity: { gt: 0 } } });
    if (withStock > 0) throw new AppError("Cannot deactivate a variant that still has stock", 409);
  }

  const variant = await prisma.productVariant.update({
    where: { id },
    data: {
      ...(b.colourCode !== undefined && { colourCode: b.colourCode }),
      ...(b.colour !== undefined && { colour: b.colour }),
      ...(b.size !== undefined && { size: b.size }),
      ...(b.swatchHex !== undefined && { swatchHex: b.swatchHex }),
      ...(b.dimensions !== undefined && { dimensions: b.dimensions ?? Prisma.DbNull }),
      ...(b.specifications !== undefined && { specifications: b.specifications ?? Prisma.DbNull }),
      ...(b.listPrice !== undefined && { listPrice: b.listPrice }),
      ...(b.reorderLevel !== undefined && { reorderLevel: b.reorderLevel }),
      ...(b.manufacturerAvailability !== undefined && { manufacturerAvailability: b.manufacturerAvailability }),
      ...(b.isActive !== undefined && { isActive: b.isActive }),
    },
  });
  res.json(variant);
});
