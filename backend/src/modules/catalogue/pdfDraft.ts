import { createHash, randomUUID } from "node:crypto";
import { fork } from "node:child_process";
import sharp from "sharp";
import { z } from "zod";
import { prisma } from "../../db.js";
import { AppError } from "../../errors.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { readObject, removeObject, saveObject } from "../../storage/imageStorage.js";
import { catalogueIndex, type Proposal } from "./catalogueSheet.js";
import { specificationsSchema, variantInputSchema } from "./product.schemas.js";
import { normal } from "../spreadsheets.js";
import type { PdfAsset, PdfPage } from "./pdfReader.js";

export type Progress = {
  state: "QUEUED" | "READING" | "READY" | "STOPPED";
  brand: string;
  category: string;
  total: number;
  done: number[];
  failed: number[];
  empty: number[];
  photos: number;
  colours: number;
  models?: number;
  matched?: number;
  pending?: number;
};
const label = (max: number) => z.string().trim().min(1).max(max);
export const settings = z.object({ brand: label(100), category: label(100).default("Uncategorised") });
export const editable = settings.extend({
  name: label(120),
  modelCode: label(60).optional(),
  series: label(80).optional(),
  description: label(2000).optional(),
  specifications: specificationsSchema,
  variants: z
    .array(variantInputSchema.pick({ colour: true, colourCode: true, sku: true, size: true }))
    .min(1)
    .max(100),
});
export const pdfReview = z.object({
  data: editable,
  overwrite: z.array(z.enum(["series", "description", "specifications", "modelCode"])).default([]),
  verify: z.boolean().default(false),
});
type Match = Awaited<ReturnType<typeof catalogueIndex>>;
type Fields = z.infer<typeof pdfReview>["overwrite"];
export function planPdf(match: Match, data: Proposal, page: number, caution: string, overwrite: Fields = []) {
  const validation = editable.safeParse(data);
  let error = validation.success ? null : validation.error.issues[0]!.message;
  let info: ReturnType<Match> | undefined;
  try {
    info = match(data);
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    error = e.message;
  }
  const existing = info?.product;
  const changes: Record<string, unknown> = {};
  if (existing) {
    for (const field of ["series", "description", "specifications", "modelCode"] as const) {
      const value = data[field];
      if (value?.length && JSON.stringify(value) !== JSON.stringify(existing[field]))
        changes[field] = existing[field];
    }
    for (const incoming of info!.additions) {
      if (
        existing.variants.some(
          (v) =>
            normal(v.size) === normal(incoming.size) &&
            ((incoming.colour && normal(v.colour) === normal(incoming.colour)) ||
              (incoming.colourCode && normal(v.colourCode) === normal(incoming.colourCode))),
        )
      )
        error = "Possible duplicate option. Check both colour name and code.";
    }
  }
  const warning =
    error || caution || (Object.keys(changes).length ? "Review changes to existing details" : "");
  return {
    error,
    matchInfo: {
      page,
      productId: existing?.id ?? null,
      newVariants: info?.additions.length ?? 0,
      changes,
      overwrite,
      currentVersion: existing?.updatedAt.toISOString() ?? null,
      warning,
    } as Prisma.InputJsonObject,
    status: error ? ("ERROR" as const) : warning ? ("PENDING" as const) : ("APPROVED" as const),
  };
}
export function identity(p: Proposal) {
  return JSON.stringify([normal(p.brand), normal(p.category), normal(p.name)]);
}
export function sameModel(a: Proposal, b: Proposal) {
  return (
    normal(a.brand) === normal(b.brand) &&
    (a.modelCode && b.modelCode ? normal(a.modelCode) === normal(b.modelCode) : identity(a) === identity(b))
  );
}
export async function stageImage(asset: PdfAsset, sourceDocumentKey: string, page: number, saved: string[]) {
  const sourceFileKey = randomUUID() + ".webp",
    thumbnailFileKey = randomUUID() + ".webp";
  const { body, ...metadata } = asset;
  const thumb = await sharp(body)
    .resize(280, 280, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 85 })
    .toBuffer();
  await saveObject(sourceFileKey, body, "image/webp");
  saved.push(sourceFileKey);
  await saveObject(thumbnailFileKey, thumb, "image/webp");
  saved.push(thumbnailFileKey);
  return {
    sourcePage: page,
    sourceDocumentKey,
    sourceFileKey,
    thumbnailFileKey,
    mimeType: "image/webp",
    sourceName: "Page " + page + " " + asset.kind,
    extractionMetadata: metadata,
    contentHash: createHash("sha256").update(body).digest("hex"),
    confidence: asset.rowKey ? ("MEDIUM" as const) : ("LOW" as const),
    matchEvidence: [asset.method],
  };
}
type Result = PdfPage & { failed?: boolean; error?: string; done?: boolean };
async function run(id: number) {
  const batch = await prisma.catalogueImport.findUniqueOrThrow({ where: { id } });
  const progress = batch.pdfProgress as unknown as Progress;
  if (!progress || progress.state !== "QUEUED" || !batch.sourceFileKey) return;
  const key = batch.sourceFileKey;
  const claim = await prisma.catalogueImport.updateMany({
    where: { id, pdfProgress: { path: ["state"], equals: "QUEUED" } },
    data: { pdfProgress: { ...progress, state: "READING" } },
  });
  if (!claim.count) return;
  const body = await readObject(key);
  const match = await catalogueIndex(prisma);
  const prior = await prisma.catalogueImportRow.findMany({
    where: { importId: id, status: { not: "REJECTED" } },
  });
  const seen = prior.map((r) => (r.reviewedData ?? r.extractedData) as unknown as Proposal);
  const source = import.meta.url.endsWith(".ts");
  const child = fork(new URL(source ? "./pdfWorker.ts" : "./pdfWorker.js", import.meta.url), [], {
    execArgv: source ? ["--import", "tsx"] : [],
    serialization: "advanced",
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  progress.state = "READING";
  await new Promise<void>((resolve, reject) => {
    let timer: NodeJS.Timeout;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        child.kill();
        reject(new Error("Timeout"));
      }, 180000);
    };
    arm();
    child.once("error", reject);
    child.once("exit", () => {
      clearTimeout(timer);
      reject(new Error("Reader stopped"));
    });
    child.on("message", async (r: Result) => {
      clearTimeout(timer);
      if (r.done) {
        resolve();
        return;
      }
      if (r.error) {
        reject(new Error(r.error));
        return;
      }
      const saved: string[] = [];
      progress.total = r.total;
      const count = seen.length;
      try {
        if (r.failed) throw new Error("Page unavailable");
        const rows = r.rows.map((row) => {
          const duplicate = seen.some((other) => sameModel(other, row.data));
          const plan = planPdf(
            match,
            row.data,
            r.number,
            duplicate ? "Repeated model. Check earlier pages." : row.caution,
          );
          seen.push(row.data);
          return {
            importId: id,
            ...plan,
            rowKey: row.rowKey,
            extractedData: row.data,
            sourceRows: [{ page: r.number, ocr: r.scanned }],
          };
        });
        const images: Prisma.CatalogueImportImageCreateManyInput[] = [];
        for (const a of r.assets)
          images.push({ importId: id, ...(await stageImage(a, key, r.number, saved)) });
        const duplicates = await prisma.catalogueImportImage.findMany({
          where: { contentHash: { in: images.map((i) => i.contentHash!) } },
          select: { id: true, contentHash: true },
        });
        const hashes = new Map(duplicates.map((d) => [d.contentHash, d.id]));
        for (const image of images) image.duplicateOfImageId = hashes.get(image.contentHash!) ?? null;
        const next = {
          ...progress,
          done: [...progress.done, r.number],
          failed: progress.failed.filter((n) => n !== r.number),
          empty: !rows.length && !images.length ? [...progress.empty, r.number] : progress.empty,
          models: (progress.models ?? 0) + rows.length,
          matched: (progress.matched ?? 0) + rows.filter((r) => r.matchInfo.productId).length,
          pending: (progress.pending ?? 0) + rows.filter((r) => r.status !== "APPROVED").length,
          photos: progress.photos + r.assets.filter((a) => a.kind === "photo").length,
          colours: progress.colours + r.assets.filter((a) => a.kind !== "photo").length,
        };
        await prisma.$transaction([
          prisma.catalogueImportRow.createMany({ data: rows }),
          prisma.catalogueImportImage.createMany({ data: images }),
          prisma.catalogueImport.update({ where: { id }, data: { pdfProgress: next } }),
        ]);
        Object.assign(progress, next);
      } catch {
        seen.length = count;
        await Promise.allSettled(saved.map(removeObject));
        if (!progress.failed.includes(r.number)) progress.failed.push(r.number);
        try {
          await prisma.catalogueImport.update({ where: { id }, data: { pdfProgress: progress } });
        } catch (e) {
          child.kill();
          reject(e);
          return;
        }
      }
      if (child.connected) {
        arm();
        child.send({ next: true });
      }
    });
    child.send({ body, brand: progress.brand, category: progress.category, skip: progress.done });
  });
  progress.state = "READY";
  await prisma.catalogueImport.update({ where: { id }, data: { pdfProgress: progress, uploadError: null } });
}

const jobs = new Set<number>();
let busy = false;
export async function queuePdf(id: number) {
  jobs.add(id);
  if (busy) return;
  busy = true;
  try {
    for (const next of jobs) {
      try {
        await run(next);
      } catch {
        await prisma.$executeRaw`UPDATE catalogue_imports SET "pdfProgress"=jsonb_set("pdfProgress",'{state}','"STOPPED"'), "uploadError"='Reader stopped. Check the PDF and retry. Only unlocked PDFs up to 1,000 pages are supported.' WHERE id=${next}`;
      } finally {
        jobs.delete(next);
      }
    }
  } finally {
    busy = false;
  }
}
export function schedule(id: number) {
  void queuePdf(id).catch(() => console.error("Unable to save catalogue reader status"));
}
export async function resumePdfs() {
  const batches = await prisma.$queryRaw<
    { id: number }[]
  >`UPDATE catalogue_imports SET "pdfProgress"=jsonb_set("pdfProgress",'{state}','"QUEUED"') WHERE "pdfProgress"->>'state' IN ('QUEUED','READING') RETURNING id`;
  for (const { id } of batches) schedule(id);
}
export async function uploadPdf(file: Express.Multer.File, fields: unknown, userId: number) {
  if (!file.buffer.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw new AppError("Choose a PDF catalogue");
  const valid = settings.safeParse(fields);
  if (!valid.success) throw new AppError("Enter the manufacturer for this PDF");
  const sourceHash = createHash("sha256").update(file.buffer).digest("hex");
  const sourceFileKey = randomUUID() + ".pdf";
  await saveObject(sourceFileKey, file.buffer, "application/pdf");
  try {
    const batch = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${sourceHash}))`;
      const existing = await tx.catalogueImport.findFirst({
        where: {
          sourceHash,
          sourceType: "application/pdf",
          pdfProgress: { path: ["state"], string_starts_with: "" },
        },
      });
      if (existing) return existing;
      const pdfProgress: Progress = {
        ...valid.data,
        total: 0,
        done: [],
        failed: [],
        empty: [],
        photos: 0,
        colours: 0,
        state: "QUEUED",
      };
      return tx.catalogueImport.create({
        data: {
          sourceHash,
          sourceFileKey,
          sourceName: file.originalname,
          sourceType: "application/pdf",
          uploadedById: userId,
          pdfProgress,
        },
      });
    });
    if (batch.sourceFileKey === sourceFileKey) schedule(batch.id);
    else await removeObject(sourceFileKey);
    if (normal((batch.pdfProgress as unknown as Progress).brand) !== normal(valid.data.brand))
      throw new AppError("This file already belongs to another manufacturer. Check import #" + batch.id, 409);
    return { id: batch.id, resumed: batch.sourceFileKey !== sourceFileKey };
  } catch (e) {
    await removeObject(sourceFileKey);
    throw e;
  }
}
