import {readObject} from "../../storage/imageStorage.js";
import { Router } from "express";
import { prisma } from "../../db.js";
import { AppError } from "../../errors.js";
import { requirePermission } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { brandColourSchema } from "./product.schemas.js";

export const brandColoursRouter = Router(); // mounted at /api/brands

function parseBrandId(value: unknown) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new AppError("Invalid brand id");
  return id;
}

// The manufacturer's own colour list for a brand (code, short code, name, approximate swatch)
brandColoursRouter.get("/:brandId/colours", requirePermission("catalogue.view"), async (req, res) => {
  const colours = await prisma.brandColour.findMany({ where: { brandId: parseBrandId(req.params.brandId) } });
  colours.sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  res.json(colours);
});

brandColoursRouter.put(
  "/:brandId/colours/:code",
  requirePermission("catalogue.manage"),
  validateBody(brandColourSchema),
  async (req, res) => {
    const brandId = parseBrandId(req.params.brandId);
    const code = String(req.params.code).trim();
    if (!code || code.length > 30) throw new AppError("Invalid colour code");

    const b = req.body as ReturnType<typeof brandColourSchema.parse>;
    const colour = await prisma.brandColour.upsert({
      where: { brandId_code: { brandId, code } },
      update: {
        ...(b.shortCode !== undefined && { shortCode: b.shortCode }),
        ...(b.name !== undefined && { name: b.name }),
        ...(b.swatchHex !== undefined && { swatchHex: b.swatchHex }),
        ...(b.sourceNote !== undefined && { sourceNote: b.sourceNote }),
      },
      create: {
        brandId,
        code,
        ...(b.shortCode !== undefined && { shortCode: b.shortCode }),
        ...(b.name !== undefined && { name: b.name }),
        ...(b.swatchHex !== undefined && { swatchHex: b.swatchHex }),
        ...(b.sourceNote !== undefined && { sourceNote: b.sourceNote }),
      },
    });
    res.json(colour);
  }
);

brandColoursRouter.delete("/:brandId/colours/:code", requirePermission("catalogue.manage"), async (req, res) => {
  const brandId = parseBrandId(req.params.brandId);
  await prisma.brandColour.deleteMany({ where: { brandId, code: String(req.params.code).trim() } });
  res.status(204).send();
});
brandColoursRouter.get("/:brandId/colours/:id/sample",requirePermission("catalogue.view"),async(req,res)=>{
  const colour=await prisma.brandColour.findFirst({where:{brandId:parseBrandId(req.params.brandId),id:parseBrandId(req.params.id)},include:{swatchImage:true}});
  const image=colour?.swatchImage;
  if(!image||image.reviewStatus!=="APPROVED"||image.rightsStatus!=="VERIFIED")throw new AppError("Sample not found",404);
  res.type("image/webp").set("Cache-Control","private").send(await readObject(image.thumbnailFileKey));
});
