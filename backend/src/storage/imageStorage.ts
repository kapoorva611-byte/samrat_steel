import fs from "node:fs/promises";
import path from "node:path";

export type ImageSize = "thumb" | "medium";

const KEY_PATTERN = /^[0-9a-f-]{36}$/;

export function imageDir() {
  return path.resolve(process.env.UPLOAD_DIR ?? "uploads", "images");
}

export function imageFileName(key: string, size: ImageSize) {
  if (!KEY_PATTERN.test(key)) throw new Error("Invalid image key");
  return `${key}-${size}.webp`;
}

export function imagePath(key: string, size: ImageSize) {
  return path.join(imageDir(), imageFileName(key, size));
}

export async function saveImage(key: string, files: { thumb: Buffer; medium: Buffer }) {
  await fs.mkdir(imageDir(), { recursive: true });
  try {
    await fs.writeFile(imagePath(key, "thumb"), files.thumb);
    await fs.writeFile(imagePath(key, "medium"), files.medium);
  } catch (error) {
    await removeImage(key);
    throw error;
  }
}

export async function removeImage(key: string) {
  await Promise.all(
    (["thumb", "medium"] as const).map((size) => fs.rm(imagePath(key, size), { force: true })),
  );
}
