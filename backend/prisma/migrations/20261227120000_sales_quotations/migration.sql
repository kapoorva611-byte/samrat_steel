BEGIN;
-- AlterTable
ALTER TABLE "stock_levels" ADD COLUMN     "reserved" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "stock_requests" ADD COLUMN     "salesLineId" INTEGER;

-- CreateTable
CREATE TABLE "customers" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "phone" TEXT,
    "address" TEXT NOT NULL,
    "business" TEXT NOT NULL,
    "gstin" TEXT NOT NULL,
    "godownId" INTEGER NOT NULL,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_settings" (
    "id" SERIAL NOT NULL,
    "data" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" INTEGER NOT NULL,

    CONSTRAINT "sales_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_drafts" (
    "id" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "godownId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sales_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_counters" (
    "series" TEXT NOT NULL,
    "value" INTEGER NOT NULL,

    CONSTRAINT "sales_counters_pkey" PRIMARY KEY ("series")
);

-- CreateTable
CREATE TABLE "sales_documents" (
    "id" SERIAL NOT NULL,
    "number" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "delivery" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validUntil" TEXT,
    "godownId" INTEGER NOT NULL,
    "createdById" INTEGER NOT NULL,
    "customerId" INTEGER,
    "sourceId" INTEGER,
    "snapshot" JSONB NOT NULL,
    "total" DECIMAL(14,2) NOT NULL,
    "paid" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "balance" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "refunded" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "credit" DECIMAL(14,2) NOT NULL DEFAULT 0,

    CONSTRAINT "sales_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_lines" (
    "id" SERIAL NOT NULL,
    "documentId" INTEGER NOT NULL,
    "variantId" INTEGER,
    "untracked" INTEGER NOT NULL DEFAULT 0,
    "tracking" TEXT NOT NULL DEFAULT 'TRACKED',
    "reconciledAt" TIMESTAMP(3),
    "quantity" INTEGER NOT NULL,
    "rate" DECIMAL(12,2) NOT NULL,
    "reserved" INTEGER NOT NULL DEFAULT 0,
    "dispatched" INTEGER NOT NULL DEFAULT 0,
    "delivered" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "sales_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_events" (
    "id" SERIAL NOT NULL,
    "documentId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "requestKey" TEXT,
    "fingerprint" TEXT,
    "amount" DECIMAL(14,2),
    "method" TEXT,
    "reference" TEXT,
    "balance" DECIMAL(14,2) NOT NULL,
    "details" JSONB NOT NULL,

    CONSTRAINT "sales_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "customers_godownId_name_idx" ON "customers"("godownId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "customers_godownId_phone_key" ON "customers"("godownId", "phone");

-- CreateIndex
CREATE INDEX "sales_drafts_userId_updatedAt_idx" ON "sales_drafts"("userId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "sales_documents_number_key" ON "sales_documents"("number");

-- CreateIndex
CREATE UNIQUE INDEX "sales_documents_sourceId_key" ON "sales_documents"("sourceId");

-- CreateIndex
CREATE INDEX "sales_documents_godownId_kind_issuedAt_idx" ON "sales_documents"("godownId", "kind", "issuedAt");

-- CreateIndex
CREATE INDEX "sales_documents_customerId_issuedAt_idx" ON "sales_documents"("customerId", "issuedAt");

-- CreateIndex
CREATE INDEX "sales_documents_createdById_issuedAt_idx" ON "sales_documents"("createdById", "issuedAt");

-- CreateIndex
CREATE INDEX "sales_documents_kind_issuedAt_idx" ON "sales_documents"("kind", "issuedAt");

-- CreateIndex
CREATE INDEX "sales_lines_variantId_idx" ON "sales_lines"("variantId");

-- CreateIndex
CREATE UNIQUE INDEX "sales_lines_documentId_variantId_key" ON "sales_lines"("documentId", "variantId");

-- CreateIndex
CREATE UNIQUE INDEX "sales_events_requestKey_key" ON "sales_events"("requestKey");

-- CreateIndex
CREATE UNIQUE INDEX "sales_events_reference_key" ON "sales_events"("reference");

-- CreateIndex
CREATE INDEX "sales_events_documentId_createdAt_idx" ON "sales_events"("documentId", "createdAt");

-- CreateIndex
CREATE INDEX "sales_events_createdAt_userId_idx" ON "sales_events"("createdAt", "userId");

-- CreateIndex
CREATE INDEX "stock_requests_salesLineId_idx" ON "stock_requests"("salesLineId");

-- AddForeignKey
ALTER TABLE "stock_requests" ADD CONSTRAINT "stock_requests_salesLineId_fkey" FOREIGN KEY ("salesLineId") REFERENCES "sales_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_godownId_fkey" FOREIGN KEY ("godownId") REFERENCES "godowns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_settings" ADD CONSTRAINT "sales_settings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_drafts" ADD CONSTRAINT "sales_drafts_godownId_fkey" FOREIGN KEY ("godownId") REFERENCES "godowns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_drafts" ADD CONSTRAINT "sales_drafts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_godownId_fkey" FOREIGN KEY ("godownId") REFERENCES "godowns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "sales_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_lines" ADD CONSTRAINT "sales_lines_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_lines" ADD CONSTRAINT "sales_lines_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "sales_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_events" ADD CONSTRAINT "sales_events_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_events" ADD CONSTRAINT "sales_events_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "sales_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE stock_levels ADD CONSTRAINT stock_reservations_within_balance CHECK (reserved BETWEEN 0 AND quantity);
ALTER TABLE sales_lines ADD CONSTRAINT valid_fulfilment CHECK (
 quantity>0 AND rate>0 AND untracked BETWEEN 0 AND quantity AND (untracked=quantity OR "variantId" IS NOT NULL) AND reserved BETWEEN 0 AND quantity-untracked AND dispatched>=0 AND delivered BETWEEN 0 AND dispatched AND reserved+dispatched<=quantity
);
ALTER TABLE sales_documents ADD CONSTRAINT valid_sales_balance CHECK (
 total>0 AND balance BETWEEN 0 AND total AND paid BETWEEN 0 AND total AND refunded BETWEEN 0 AND paid AND credit BETWEEN 0 AND total
);
UPDATE roles SET permissions = array_append(permissions,'sales.use')
WHERE name IN ('Admin','Staff','Billing Staff','Godown Manager') AND NOT ('sales.use'=ANY(permissions));
COMMIT;
