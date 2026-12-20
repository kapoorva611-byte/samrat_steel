-- CreateEnum
CREATE TYPE "StockRequestType" AS ENUM ('ADDITION', 'DISCREPANCY');

-- CreateEnum
CREATE TYPE "StockRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "StockDiscrepancyReason" AS ENUM ('DAMAGE', 'MISSING', 'COUNT_MISMATCH', 'OTHER');

-- CreateEnum
CREATE TYPE "StockTransferStatus" AS ENUM ('IN_TRANSIT', 'PARTIALLY_RECEIVED', 'COMPLETED');

-- CreateTable
CREATE TABLE "godown_assignments" (
    "userId" INTEGER NOT NULL,
    "godownId" INTEGER NOT NULL,
    "assignedById" INTEGER,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "godown_assignments_pkey" PRIMARY KEY ("userId","godownId")
);

-- CreateTable
CREATE TABLE "stock_requests" (
    "id" SERIAL NOT NULL,
    "type" "StockRequestType" NOT NULL,
    "status" "StockRequestStatus" NOT NULL DEFAULT 'PENDING',
    "variantId" INTEGER NOT NULL,
    "godownId" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "reasonText" TEXT NOT NULL,
    "discrepancyReason" "StockDiscrepancyReason",
    "note" TEXT NOT NULL,
    "requestedById" INTEGER NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" INTEGER,
    "decidedAt" TIMESTAMP(3),
    "approvedQuantity" INTEGER,
    "rejectionReason" TEXT,
    "stockBefore" INTEGER,
    "stockAfter" INTEGER,

    CONSTRAINT "stock_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_transfers" (
    "id" SERIAL NOT NULL,
    "variantId" INTEGER NOT NULL,
    "fromGodownId" INTEGER NOT NULL,
    "toGodownId" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "receivedQuantity" INTEGER NOT NULL DEFAULT 0,
    "status" "StockTransferStatus" NOT NULL DEFAULT 'IN_TRANSIT',
    "note" TEXT,
    "requestedById" INTEGER NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "stock_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_transfer_receipts" (
    "id" SERIAL NOT NULL,
    "transferId" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "note" TEXT,
    "receivedById" INTEGER NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_transfer_receipts_pkey" PRIMARY KEY ("id")
);

-- Keep invalid quantities and same-godown transfers out of the ledger.
ALTER TABLE "stock_requests"
  ADD CONSTRAINT "stock_requests_quantity_positive" CHECK ("quantity" > 0),
  ADD CONSTRAINT "stock_requests_approved_quantity_positive" CHECK ("approvedQuantity" IS NULL OR "approvedQuantity" > 0),
  ADD CONSTRAINT "stock_requests_stock_snapshots_non_negative" CHECK (("stockBefore" IS NULL OR "stockBefore" >= 0) AND ("stockAfter" IS NULL OR "stockAfter" >= 0));

ALTER TABLE "stock_transfers"
  ADD CONSTRAINT "stock_transfers_quantity_positive" CHECK ("quantity" > 0),
  ADD CONSTRAINT "stock_transfers_received_quantity_valid" CHECK ("receivedQuantity" >= 0 AND "receivedQuantity" <= "quantity"),
  ADD CONSTRAINT "stock_transfers_distinct_godowns" CHECK ("fromGodownId" <> "toGodownId");

ALTER TABLE "stock_transfer_receipts"
  ADD CONSTRAINT "stock_transfer_receipts_quantity_positive" CHECK ("quantity" > 0);

-- CreateIndex
CREATE INDEX "godown_assignments_godownId_idx" ON "godown_assignments"("godownId");

-- CreateIndex
CREATE INDEX "stock_requests_status_requestedAt_idx" ON "stock_requests"("status", "requestedAt");

-- CreateIndex
CREATE INDEX "stock_requests_requestedById_requestedAt_idx" ON "stock_requests"("requestedById", "requestedAt");

-- CreateIndex
CREATE INDEX "stock_requests_godownId_status_idx" ON "stock_requests"("godownId", "status");

-- CreateIndex
CREATE INDEX "stock_transfers_status_requestedAt_idx" ON "stock_transfers"("status", "requestedAt");

-- CreateIndex
CREATE INDEX "stock_transfers_requestedById_requestedAt_idx" ON "stock_transfers"("requestedById", "requestedAt");

-- CreateIndex
CREATE INDEX "stock_transfers_toGodownId_status_idx" ON "stock_transfers"("toGodownId", "status");

-- CreateIndex
CREATE INDEX "stock_transfer_receipts_transferId_receivedAt_idx" ON "stock_transfer_receipts"("transferId", "receivedAt");

-- CreateIndex
CREATE INDEX "stock_transfer_receipts_receivedById_receivedAt_idx" ON "stock_transfer_receipts"("receivedById", "receivedAt");

-- AddForeignKey
ALTER TABLE "godown_assignments" ADD CONSTRAINT "godown_assignments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "godown_assignments" ADD CONSTRAINT "godown_assignments_godownId_fkey" FOREIGN KEY ("godownId") REFERENCES "godowns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "godown_assignments" ADD CONSTRAINT "godown_assignments_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_requests" ADD CONSTRAINT "stock_requests_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_requests" ADD CONSTRAINT "stock_requests_godownId_fkey" FOREIGN KEY ("godownId") REFERENCES "godowns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_requests" ADD CONSTRAINT "stock_requests_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_requests" ADD CONSTRAINT "stock_requests_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_fromGodownId_fkey" FOREIGN KEY ("fromGodownId") REFERENCES "godowns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_toGodownId_fkey" FOREIGN KEY ("toGodownId") REFERENCES "godowns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_receipts" ADD CONSTRAINT "stock_transfer_receipts_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "stock_transfers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_receipts" ADD CONSTRAINT "stock_transfer_receipts_receivedById_fkey" FOREIGN KEY ("receivedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
