import { randomUUID } from "node:crypto";
import { prisma } from "../../db.js";
import { saveObject } from "../../storage/imageStorage.js";
import { digest, processImage } from "./image.processing.js";

// Only original source keys are immutable. Each review keeps its own replaceable thumbnail.
export async function stagePhotos(files: { buffer: Buffer; sourceName: string }[], saved: string[]) {
  const hashes = files.map((file) => digest(file.buffer));
  const known = new Map<string, { id: number | null; sourceFileKey: string }>();
  if (hashes.length) {
    const previous = await prisma.catalogueImportImage.findMany({
      where: { contentHash: { in: hashes }, replacementFileKey: null,
        extractionMetadata: { path: ["optimized"], equals: true } },
      select: { id: true, sourceFileKey: true, contentHash: true },
    });
    for (const item of previous)
      if (/^[0-9a-f-]{36}\.webp$/.test(item.sourceFileKey)) known.set(item.contentHash, item);
  }
  const result = [];
  // Process two at a time. Wait for both before attempting cleanup on failure.
  for (let start = 0; start < files.length; start += 2) {
    const pair = files.slice(start, start + 2).map(async (file, index) => {
      const contentHash = hashes[start + index]!;
      const prior = known.get(contentHash);
      const sourceFileKey = prior ? "ref-" + randomUUID() + "-" + prior.sourceFileKey : randomUUID() + ".webp";
      if (!prior) known.set(contentHash, { id: null, sourceFileKey });
      const thumbnailFileKey = randomUUID() + ".webp";
      const { medium, thumb } = await processImage(file.buffer, file.sourceName, true);
      if (!prior) {
        await saveObject(sourceFileKey, medium, "image/webp");
        saved.push(sourceFileKey);
      }
      await saveObject(thumbnailFileKey, thumb, "image/webp");
      saved.push(thumbnailFileKey);
      return { contentHash, sourceFileKey, thumbnailFileKey, duplicateOfImageId: prior?.id ?? null, mimeType: "image/webp" };
    });
    for (const item of await Promise.allSettled(pair)) {
      if (item.status === "rejected") throw item.reason;
      result.push(item.value);
    }
  }
  return result;
}
