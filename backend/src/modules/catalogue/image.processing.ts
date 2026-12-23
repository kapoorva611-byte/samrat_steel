import sharp from "sharp";
import { createHash } from "node:crypto";
import { AppError } from "../../errors.js";

const setting = (name: string, fallback: number, min: number, max: number) => {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};
const maxPixels = 40_000_000;
export const uploadLimit = 12 * 1024 * 1024;
export const digest = (buffer: Buffer) => createHash("sha256").update(buffer).digest("hex");

export async function processImage(buffer: Buffer, fileName: string, extracted = false) {
  if (!buffer.length || buffer.length > (extracted ? 32 * 1024 * 1024 : uploadLimit))
    throw new AppError("Choose a smaller photo (up to 12 MB).");
  try {
    const base = sharp(buffer, { limitInputPixels: maxPixels, failOn: "error" });
    const meta = await base.metadata();
    if (!["jpeg", "png", "webp"].includes(meta.format) || (meta.pages ?? 1) > 1)
      throw new AppError("Use a still JPEG, PNG or WebP photo.");
    const side = setting("PRODUCT_IMAGE_MAX_PX", 800, 320, 2000);
    const target = setting("PRODUCT_IMAGE_TARGET_KB", 100, 40, 500) * 1024;
    const resized = base.rotate().flatten({ background: "#fff" })
      .resize(side, side, { fit: "inside", withoutEnlargement: true });
    // Bound work and retain a quality floor on unusually detailed images.
    let medium = await resized.clone().webp({ quality: 84 }).toBuffer();
    for (const quality of [74, 64]) {
      if (medium.length <= target) break;
      medium = await resized.clone().webp({ quality }).toBuffer();
    }
    const thumb = await sharp(medium).resize(200, 200, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 72 }).toBuffer();
    return { thumb, medium };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(`${fileName} could not be read. Choose a smaller JPEG, PNG or WebP photo.`);
  }
}
