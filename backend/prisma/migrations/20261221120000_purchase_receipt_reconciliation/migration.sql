ALTER TYPE "StockTransferStatus" ADD VALUE 'INITIATED' BEFORE 'IN_TRANSIT';
ALTER TABLE "stock_transfers" ADD COLUMN "dispatchedQuantity" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "stock_transfers" ADD COLUMN "writtenOffQuantity" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "stock_transfers" ADD COLUMN "dispatchNote" TEXT;
ALTER TABLE "stock_transfers" ADD COLUMN "dispatchedById" INTEGER;
ALTER TABLE "stock_transfers" ADD COLUMN "dispatchedAt" TIMESTAMP(3);
ALTER TABLE "stock_transfers" ALTER COLUMN "status" SET DEFAULT 'INITIATED';
UPDATE "stock_transfers" SET "dispatchedQuantity" = "quantity" WHERE "status" <> 'INITIATED';
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_dispatchedById_fkey" FOREIGN KEY ("dispatchedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "stock_requests" ADD COLUMN "transferId" INTEGER;
CREATE INDEX "stock_requests_transferId_idx" ON "stock_requests"("transferId");
ALTER TABLE "stock_requests" ADD CONSTRAINT "stock_requests_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "stock_transfers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TYPE "PurchaseInvoiceStatus" AS ENUM ('OPEN', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED');
CREATE TYPE "GoodsReceiptStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TABLE "suppliers" (
  "id" SERIAL NOT NULL,
  "name" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "suppliers_name_key" ON "suppliers"("name");

CREATE TABLE "purchase_invoices" (
  "id" SERIAL NOT NULL,
  "supplierId" INTEGER NOT NULL,
  "invoiceNumber" TEXT NOT NULL,
  "invoiceDate" TIMESTAMP(3),
  "status" "PurchaseInvoiceStatus" NOT NULL DEFAULT 'OPEN',
  "note" TEXT,
  "recordedById" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "purchase_invoices_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "purchase_invoices_supplierId_invoiceNumber_key" ON "purchase_invoices"("supplierId", "invoiceNumber");
CREATE INDEX "purchase_invoices_status_createdAt_idx" ON "purchase_invoices"("status", "createdAt");
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "purchase_invoice_lines" (
  "id" SERIAL NOT NULL,
  "invoiceId" INTEGER NOT NULL,
  "variantId" INTEGER NOT NULL,
  "invoiceQuantity" INTEGER NOT NULL,
  "unitCost" DECIMAL(12,2),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "purchase_invoice_lines_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "purchase_invoice_lines_invoiceId_variantId_key" ON "purchase_invoice_lines"("invoiceId", "variantId");
CREATE INDEX "purchase_invoice_lines_variantId_idx" ON "purchase_invoice_lines"("variantId");
ALTER TABLE "purchase_invoice_lines" ADD CONSTRAINT "purchase_invoice_lines_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "purchase_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_invoice_lines" ADD CONSTRAINT "purchase_invoice_lines_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "goods_receipts" (
  "id" SERIAL NOT NULL,
  "invoiceId" INTEGER NOT NULL,
  "godownId" INTEGER NOT NULL,
  "status" "GoodsReceiptStatus" NOT NULL DEFAULT 'PENDING',
  "note" TEXT,
  "submittedById" INTEGER NOT NULL,
  "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decidedById" INTEGER,
  "decidedAt" TIMESTAMP(3),
  "rejectionReason" TEXT,
  CONSTRAINT "goods_receipts_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "goods_receipts_status_submittedAt_idx" ON "goods_receipts"("status", "submittedAt");
CREATE INDEX "goods_receipts_invoiceId_status_idx" ON "goods_receipts"("invoiceId", "status");
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "purchase_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_godownId_fkey" FOREIGN KEY ("godownId") REFERENCES "godowns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_submittedById_fkey" FOREIGN KEY ("submittedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "goods_receipt_lines" (
  "id" SERIAL NOT NULL,
  "goodsReceiptId" INTEGER NOT NULL,
  "invoiceLineId" INTEGER NOT NULL,
  "physicallyReceivedQty" INTEGER NOT NULL,
  "damagedQty" INTEGER NOT NULL DEFAULT 0,
  "rejectedQty" INTEGER NOT NULL DEFAULT 0,
  "approvedQty" INTEGER,
  "note" TEXT,
  CONSTRAINT "goods_receipt_lines_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "goods_receipt_lines_goodsReceiptId_invoiceLineId_key" ON "goods_receipt_lines"("goodsReceiptId", "invoiceLineId");
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_goodsReceiptId_fkey" FOREIGN KEY ("goodsReceiptId") REFERENCES "goods_receipts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_invoiceLineId_fkey" FOREIGN KEY ("invoiceLineId") REFERENCES "purchase_invoice_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
