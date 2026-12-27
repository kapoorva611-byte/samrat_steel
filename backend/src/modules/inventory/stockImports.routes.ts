import { createHash } from "node:crypto";
import { Router } from "express";
import multer from "multer";
import { prisma } from "../../db.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { AppError } from "../../errors.js";
import { download, normal, readQuantities, sheetVariantIds, stockSheet } from "../spreadsheets.js";
import { adjustInTransaction } from "./stock.service.js";

export const stockImports = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { files: 1, fileSize: 12 * 1024 * 1024 } });
stockImports.get("/template", async (req,res) => {
  if (req.query.prefill !== "1") return download(res, "stock");
  const file = await stockSheet(prisma);
  res.attachment("samrat-stock-count.xlsx").send(file);
});

type Input = { data?: Record<string,string>; rowNumber: number; sku: string; quantity: number | null; error: string | null };
async function preview(db: Prisma.TransactionClient, godownId: number, mode: string, input: Input[]) {
  const location = await db.godown.findFirst({ where: { id: godownId, isActive: true } });
  if (!location) throw new AppError("Choose an active godown");
  const variants = await db.productVariant.findMany({
    where: { id: { in: await sheetVariantIds(db, input) }, isActive: true, product: { isActive: true } },
    select: { id: true, sku: true, product: { select: { name: true } }, colour: true, size: true,
      stockLevels: { where: { godownId }, select: { quantity: true, updatedAt: true, countedAt: true } },
      stockMovements: { where: { godownId }, take: 1, select: { id: true } } },
  });
  const bySku = new Map<string, typeof variants[number] | null>();
  for (const variant of variants) {
    const key = normal(variant.sku);
    bySku.set(key, bySku.has(key) ? null : variant);
  }
  return input.map(({ rowNumber, sku, quantity, error, data }) => {
    const variant = bySku.get(normal(sku));
    if (data?.["variant id"] && Number(data["variant id"]) !== variant?.id)
      error ||= "The SKU and variant do not match. Download a fresh stock sheet.";
    const level = variant?.stockLevels[0];
    const current = level?.quantity ?? 0;
    const result = quantity === null ? null : mode === "ADD" ? current + quantity : quantity;
    if (!variant) error ||= "Unknown, inactive or ambiguous SKU";
    if (mode === "OPENING" && (current || level?.countedAt || variant?.stockMovements.length)) error ||= "Already recorded. Use an admin adjustment.";
    if (result !== null && result > 2147483647) error ||= "Balance is too large";
    return { rowNumber, sku, quantity, current, result, error, variantId: variant?.id ?? null,
      product: [variant?.product.name, variant?.colour, variant?.size].filter(Boolean).join(" · "),
      version: level?.updatedAt.toISOString() ?? null };
  });
}

stockImports.post("/preview", upload.single("file"), async (req,res) => {
  const godownId = Number(req.body?.godownId);
  const mode = req.body?.mode;
  if (!Number.isSafeInteger(godownId) || godownId <= 0 || !["OPENING","ADD"].includes(mode)) throw new AppError("Choose a godown and import mode");
  const rows = await preview(prisma, godownId, mode, await readQuantities(req.file));
  if (rows.some(r => r.error)) return res.json({ rows, id: null });
  if (mode === "ADD" && rows.every(r => !r.quantity)) throw new AppError("Enter at least one positive quantity to add");
  // Ignore filenames, row order, and CSV versus Excel when detecting retries.
  const entries = rows.map(r => [r.variantId, r.quantity]).sort((a,b) => a[0]! - b[0]!);
  const fingerprint = createHash("sha256").update(JSON.stringify([godownId, entries])).digest("hex");
  if (await prisma.stockImport.findUnique({ where: { appliedKey: fingerprint } })) throw new AppError("These quantities have already been imported here", 409);
  const batch = await prisma.stockImport.create({ data: { godownId, mode, sourceName: req.file!.originalname, uploadedById: req.user!.id, rows, fingerprint } });
  res.json({ rows, id: batch.id });
});

stockImports.post("/:id/approve", async (req,res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) throw new AppError("Invalid stock preview");
  try {
    const result = await prisma.$transaction(async tx => {
      const batch = await tx.stockImport.findUnique({ where: { id } });
      if (!batch || batch.uploadedById !== req.user!.id) throw new AppError("Preview not found",404);
      if (batch.approvedAt) throw new AppError("Already imported",409);
      const saved = batch.rows as unknown as Awaited<ReturnType<typeof preview>>;
      const rows = await preview(tx,batch.godownId,batch.mode,saved);
      if (rows.some((row,i) => row.error || row.variantId !== saved[i]?.variantId || row.version !== saved[i]?.version || row.current !== saved[i]?.current || row.product !== saved[i]?.product)) {
        throw new AppError("Stock or product details changed. Preview the file again.",409);
      }
      const now = new Date();
      await tx.stockImport.update({ where: { id }, data: { approvedById: req.user!.id, approvedAt: now, appliedKey: batch.fingerprint } });
      for (const row of rows.sort((a,b) => a.variantId! - b.variantId!)) {
        const variantId = row.variantId!, godownId = batch.godownId;
        const quantityChange = row.result! - row.current;
        if (quantityChange) await adjustInTransaction(tx, {
          godownId, variantId, userId: req.user!.id, quantityChange, reason: "ADJUSTMENT",
          note: (batch.mode === "ADD" ? "Stock addition" : "Opening balance") + " #" + id + " (" + row.current + " to " + row.result + ")",
        }, String(id));
        if (batch.mode === "OPENING") await tx.stockLevel.upsert({
          where: { variantId_godownId: { variantId, godownId } },
          create: { variantId, godownId, countedAt: now }, update: { countedAt: now },
        });
      }
      return { imported: rows.length };
    }, { isolationLevel: "Serializable", timeout: 120000 });
    res.json(result);
  } catch (err) {
    if (["P2034","P2002"].includes((err as { code: string }).code)) throw new AppError("Already imported or stock changed. Check balances and preview again.",409);
    throw err;
  }
});
