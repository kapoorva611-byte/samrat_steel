CREATE TYPE "PurchaseInvoiceLineType" AS ENUM ('STOCK', 'CHARGE');
CREATE TYPE "PurchaseInvoiceImportStatus" AS ENUM ('REVIEW', 'IMPORTED', 'REJECTED', 'FAILED');
CREATE TYPE "PurchaseInvoiceLineMatch" AS ENUM ('EXACT', 'POSSIBLE', 'UNMATCHED', 'NON_STOCK_CHARGE');
CREATE TYPE "PurchaseInvoiceResolutionType" AS ENUM ('CREDIT_NOTE', 'SHORTAGE_WRITTEN_OFF', 'OTHER');

ALTER TABLE "purchase_invoices" ADD COLUMN "invoiceNumberNormalized" TEXT NOT NULL DEFAULT '';
UPDATE "purchase_invoices" SET "invoiceNumberNormalized" = LOWER(BTRIM("invoiceNumber"));
ALTER TABLE "purchase_invoices" ALTER COLUMN "invoiceNumberNormalized" DROP DEFAULT;
ALTER TABLE "purchase_invoices" ADD COLUMN "destinationGodownId" INTEGER;
ALTER TABLE "purchase_invoices" ADD COLUMN "originalDocumentKey" TEXT;
ALTER TABLE "purchase_invoices" ADD COLUMN "originalDocumentName" TEXT;
ALTER TABLE "purchase_invoices" ADD COLUMN "originalDocumentType" TEXT;
ALTER TABLE "purchase_invoices" ADD COLUMN "subtotal" DECIMAL(12,2);
ALTER TABLE "purchase_invoices" ADD COLUMN "taxTotal" DECIMAL(12,2);
ALTER TABLE "purchase_invoices" ADD COLUMN "discountTotal" DECIMAL(12,2);
ALTER TABLE "purchase_invoices" ADD COLUMN "invoiceTotal" DECIMAL(12,2);
ALTER TABLE "purchase_invoices" ADD COLUMN "extractionData" JSONB;
CREATE UNIQUE INDEX "purchase_invoices_supplierId_invoiceNumberNormalized_key" ON "purchase_invoices"("supplierId", "invoiceNumberNormalized");
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_destinationGodownId_fkey" FOREIGN KEY ("destinationGodownId") REFERENCES "godowns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "purchase_invoice_lines" ADD COLUMN "lineType" "PurchaseInvoiceLineType" NOT NULL DEFAULT 'STOCK';
ALTER TABLE "purchase_invoice_lines" ALTER COLUMN "variantId" DROP NOT NULL;
ALTER TABLE "purchase_invoice_lines" ADD COLUMN "description" TEXT;
ALTER TABLE "purchase_invoice_lines" ADD COLUMN "supplierProductCode" TEXT;
ALTER TABLE "purchase_invoice_lines" ALTER COLUMN "invoiceQuantity" SET DEFAULT 0;
ALTER TABLE "purchase_invoice_lines" ADD COLUMN "lineSubtotal" DECIMAL(12,2);
ALTER TABLE "purchase_invoice_lines" ADD COLUMN "taxRate" DECIMAL(7,4);
ALTER TABLE "purchase_invoice_lines" ADD COLUMN "taxAmount" DECIMAL(12,2);
ALTER TABLE "purchase_invoice_lines" ADD COLUMN "discountAmount" DECIMAL(12,2);
ALTER TABLE "purchase_invoice_lines" ADD COLUMN "lineTotal" DECIMAL(12,2);
ALTER TABLE "goods_receipt_lines" ADD COLUMN "usableQty" INTEGER NOT NULL DEFAULT 0;
UPDATE "goods_receipt_lines" SET "usableQty" = GREATEST(0, "physicallyReceivedQty" - "damagedQty" - "rejectedQty");

CREATE TABLE "supplier_product_mappings" (
  "id" SERIAL NOT NULL,
  "supplierId" INTEGER NOT NULL,
  "supplierProductCode" TEXT NOT NULL,
  "variantId" INTEGER NOT NULL,
  "createdById" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "supplier_product_mappings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "supplier_product_mappings_supplierId_supplierProductCode_key" ON "supplier_product_mappings"("supplierId", "supplierProductCode");
CREATE INDEX "supplier_product_mappings_variantId_idx" ON "supplier_product_mappings"("variantId");
ALTER TABLE "supplier_product_mappings" ADD CONSTRAINT "supplier_product_mappings_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "supplier_product_mappings" ADD CONSTRAINT "supplier_product_mappings_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "product_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "supplier_product_mappings" ADD CONSTRAINT "supplier_product_mappings_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "purchase_invoice_imports" (
  "id" SERIAL NOT NULL,
  "sourceName" TEXT NOT NULL,
  "sourceType" TEXT NOT NULL,
  "sourceHash" TEXT NOT NULL,
  "sourceFileKey" TEXT NOT NULL,
  "rawText" TEXT,
  "extractedHeader" JSONB NOT NULL,
  "status" "PurchaseInvoiceImportStatus" NOT NULL DEFAULT 'REVIEW',
  "extractionError" TEXT,
  "supplierId" INTEGER,
  "invoiceNumber" TEXT,
  "invoiceDate" TIMESTAMP(3),
  "subtotal" DECIMAL(12,2),
  "taxTotal" DECIMAL(12,2),
  "discountTotal" DECIMAL(12,2),
  "invoiceTotal" DECIMAL(12,2),
  "destinationGodownId" INTEGER,
  "uploadedById" INTEGER NOT NULL,
  "reviewedById" INTEGER,
  "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewedAt" TIMESTAMP(3),
  "importedInvoiceId" INTEGER,
  CONSTRAINT "purchase_invoice_imports_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "purchase_invoice_imports_importedInvoiceId_key" ON "purchase_invoice_imports"("importedInvoiceId");
CREATE INDEX "purchase_invoice_imports_sourceHash_uploadedAt_idx" ON "purchase_invoice_imports"("sourceHash", "uploadedAt");
CREATE INDEX "purchase_invoice_imports_status_uploadedAt_idx" ON "purchase_invoice_imports"("status", "uploadedAt");
ALTER TABLE "purchase_invoice_imports" ADD CONSTRAINT "purchase_invoice_imports_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "purchase_invoice_imports" ADD CONSTRAINT "purchase_invoice_imports_destinationGodownId_fkey" FOREIGN KEY ("destinationGodownId") REFERENCES "godowns"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "purchase_invoice_imports" ADD CONSTRAINT "purchase_invoice_imports_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_invoice_imports" ADD CONSTRAINT "purchase_invoice_imports_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "purchase_invoice_imports" ADD CONSTRAINT "purchase_invoice_imports_importedInvoiceId_fkey" FOREIGN KEY ("importedInvoiceId") REFERENCES "purchase_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "purchase_invoice_import_lines" (
  "id" SERIAL NOT NULL,
  "importId" INTEGER NOT NULL,
  "rowNumber" INTEGER NOT NULL,
  "rawText" TEXT NOT NULL,
  "description" TEXT,
  "supplierProductCode" TEXT,
  "lineType" "PurchaseInvoiceLineType" NOT NULL DEFAULT 'STOCK',
  "matchClass" "PurchaseInvoiceLineMatch" NOT NULL DEFAULT 'UNMATCHED',
  "variantId" INTEGER,
  "quantity" INTEGER,
  "unitCost" DECIMAL(12,2),
  "lineSubtotal" DECIMAL(12,2),
  "taxRate" DECIMAL(7,4),
  "taxAmount" DECIMAL(12,2),
  "discountAmount" DECIMAL(12,2),
  "lineTotal" DECIMAL(12,2),
  "reviewedData" JSONB,
  CONSTRAINT "purchase_invoice_import_lines_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "purchase_invoice_import_lines_importId_rowNumber_key" ON "purchase_invoice_import_lines"("importId", "rowNumber");
CREATE INDEX "purchase_invoice_import_lines_importId_matchClass_idx" ON "purchase_invoice_import_lines"("importId", "matchClass");
CREATE INDEX "purchase_invoice_import_lines_variantId_idx" ON "purchase_invoice_import_lines"("variantId");
ALTER TABLE "purchase_invoice_import_lines" ADD CONSTRAINT "purchase_invoice_import_lines_importId_fkey" FOREIGN KEY ("importId") REFERENCES "purchase_invoice_imports"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_invoice_import_lines" ADD CONSTRAINT "purchase_invoice_import_lines_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "product_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "purchase_invoice_resolutions" (
  "id" SERIAL NOT NULL,
  "invoiceId" INTEGER NOT NULL,
  "invoiceLineId" INTEGER,
  "type" "PurchaseInvoiceResolutionType" NOT NULL,
  "quantityResolved" INTEGER NOT NULL DEFAULT 0,
  "creditNoteNumber" TEXT,
  "creditAmount" DECIMAL(12,2),
  "note" TEXT NOT NULL,
  "createdById" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "purchase_invoice_resolutions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "purchase_invoice_resolutions_invoiceId_createdAt_idx" ON "purchase_invoice_resolutions"("invoiceId", "createdAt");
CREATE INDEX "purchase_invoice_resolutions_invoiceLineId_idx" ON "purchase_invoice_resolutions"("invoiceLineId");
ALTER TABLE "purchase_invoice_resolutions" ADD CONSTRAINT "purchase_invoice_resolutions_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "purchase_invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_invoice_resolutions" ADD CONSTRAINT "purchase_invoice_resolutions_invoiceLineId_fkey" FOREIGN KEY ("invoiceLineId") REFERENCES "purchase_invoice_lines"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "purchase_invoice_resolutions" ADD CONSTRAINT "purchase_invoice_resolutions_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
