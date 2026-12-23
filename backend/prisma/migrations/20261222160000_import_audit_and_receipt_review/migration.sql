ALTER TYPE "GoodsReceiptStatus" ADD VALUE 'DRAFT';
ALTER TYPE "GoodsReceiptStatus" ADD VALUE 'RETURNED';
ALTER TABLE "goods_receipts" ADD COLUMN "correctionOfId" INTEGER UNIQUE REFERENCES "goods_receipts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "goods_receipt_lines" ADD COLUMN "balanceBefore" INTEGER, ADD COLUMN "balanceAfter" INTEGER;
ALTER TABLE "stock_levels" ADD COLUMN "countedAt" TIMESTAMP(3);
CREATE TABLE "stock_imports" (
  "id" SERIAL PRIMARY KEY,
  "godownId" INTEGER NOT NULL REFERENCES "godowns"("id") ON UPDATE CASCADE,
  "mode" TEXT NOT NULL CHECK ("mode" IN ('ADD','OPENING')),
  "sourceName" TEXT NOT NULL, "fingerprint" TEXT NOT NULL, "appliedKey" TEXT UNIQUE,
  "rows" JSONB NOT NULL,
  "uploadedById" INTEGER NOT NULL REFERENCES "users"("id") ON UPDATE CASCADE,
  "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "approvedById" INTEGER REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "approvedAt" TIMESTAMP(3)
);
