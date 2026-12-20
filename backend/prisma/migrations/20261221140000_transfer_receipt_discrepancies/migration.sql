ALTER TABLE "stock_transfer_receipts" ADD COLUMN "discrepancyQuantity" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "stock_transfer_receipts" ADD COLUMN "discrepancyNote" TEXT;
