import fs from "node:fs/promises";
import path from "node:path";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

export type ImageSize = "thumb" | "medium";

const KEY_PATTERN = /^[0-9a-f-]{36}$/;
let s3: S3Client | undefined;

function objectStore() {
  const endpoint = process.env.OBJECT_STORAGE_ENDPOINT;
  const bucket = process.env.OBJECT_STORAGE_BUCKET;
  if (!endpoint || !bucket) return null;
  const accessKeyId = process.env.OBJECT_STORAGE_ACCESS_KEY;
  const secretAccessKey = process.env.OBJECT_STORAGE_SECRET_KEY;
  if (Boolean(accessKeyId) !== Boolean(secretAccessKey)) {
    throw new Error("Set both OBJECT_STORAGE_ACCESS_KEY and OBJECT_STORAGE_SECRET_KEY, or leave both unset to use the AWS credential provider chain");
  }
  s3 ??= new S3Client({
    endpoint,
    region: process.env.OBJECT_STORAGE_REGION ?? "us-east-1",
    forcePathStyle: process.env.OBJECT_STORAGE_FORCE_PATH_STYLE !== "false",
    ...(accessKeyId && secretAccessKey ? { credentials: { accessKeyId, secretAccessKey } } : {}),
  });
  return { s3, bucket };
}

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
  const store = objectStore();
  if (store) {
    await Promise.all(([["thumb", files.thumb], ["medium", files.medium]] as const).map(([size, body]) =>
      store.s3.send(new PutObjectCommand({ Bucket: store.bucket, Key: `images/${imageFileName(key, size)}`, Body: body, ContentType: "image/webp" }))));
    return;
  }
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
  const store = objectStore();
  if (store) {
    const { DeleteObjectCommand } = await import("@aws-sdk/client-s3");
    await Promise.all(( ["thumb", "medium"] as const).map((size) => store.s3.send(new DeleteObjectCommand({ Bucket: store.bucket, Key: `images/${imageFileName(key, size)}` }))));
    return;
  }
  await Promise.all(
    (["thumb", "medium"] as const).map((size) => fs.rm(imagePath(key, size), { force: true })),
  );
}

export async function readImage(key: string, size: ImageSize): Promise<Buffer> {
  const store = objectStore();
  if (!store) return fs.readFile(imagePath(key, size));
  const result = await store.s3.send(new GetObjectCommand({ Bucket: store.bucket, Key: `images/${imageFileName(key, size)}` }));
  if (!result.Body) throw new Error("Image object is empty");
  return Buffer.from(await result.Body.transformToByteArray());
}

// Image-free spreadsheets stay local even when an optional image bucket is configured.
function importStore(key: string) {
  if (!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(key)) throw new Error("Invalid document key");
  return key.startsWith("local-sheet-") ? null : objectStore();
}

export async function saveObject(key: string, body: Buffer, contentType: string) {
  const store = importStore(key);
  if (!store) {
    const target = path.resolve(process.env.UPLOAD_DIR ?? "uploads", "catalogue-imports", key);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, body, { flag: "wx" });
    return;
  }
  await store.s3.send(new PutObjectCommand({ Bucket: store.bucket, Key: `catalogue-imports/${key}`, Body: body, ContentType: contentType }));
}

export async function removeObject(key: string) {
  const store = importStore(key);
  if (!store) {
    await fs.rm(path.resolve(process.env.UPLOAD_DIR ?? "uploads", "catalogue-imports", key), { force: true });
    return;
  }
  const { DeleteObjectCommand } = await import("@aws-sdk/client-s3");
  await store.s3.send(new DeleteObjectCommand({ Bucket: store.bucket, Key: `catalogue-imports/${key}` }));
}

export async function readObject(key: string): Promise<Buffer> {
  const store = importStore(key);
  if (!store) return fs.readFile(path.resolve(process.env.UPLOAD_DIR ?? "uploads", "catalogue-imports", key));
  const result = await store.s3.send(new GetObjectCommand({ Bucket: store.bucket, Key: `catalogue-imports/${key}` }));
  if (!result.Body) throw new Error("Catalogue object is empty");
  return Buffer.from(await result.Body.transformToByteArray());
}
