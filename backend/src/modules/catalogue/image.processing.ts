import sharp from "sharp";
import { AppError } from "../../errors.js";

const ALLOWED_FORMATS = ["jpeg", "png", "webp"];
const MAX_PIXELS = 80_000_000;

export async function processImage(buffer: Buffer, fileName: string) {
  try {
    const meta = await sharp(buffer, { limitInputPixels: MAX_PIXELS }).metadata();
    if (!meta.format || !ALLOWED_FORMATS.includes(meta.format)) {
      throw new AppError(`${fileName}: only JPEG, PNG and WebP photos are accepted`);
    }

    const base = sharp(buffer, { limitInputPixels: MAX_PIXELS, failOn: "error" })
      .rotate()
      .flatten({ background: "#ffffff" });

    const [thumb, medium] = await Promise.all([
      base
        .clone()
        .resize(240, 240, { fit: "contain", background: "#ffffff" })
        .webp({ quality: 78 })
        .toBuffer(),
      base
        .clone()
        .resize(1200, 1200, { fit: "inside", withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer(),
    ]);

    return { thumb, medium };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(`${fileName} could not be read as a photo`);
  }
}
