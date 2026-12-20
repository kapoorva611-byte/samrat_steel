ALTER TABLE "products" ADD COLUMN "isPublished" BOOLEAN NOT NULL DEFAULT false;

CREATE TYPE "ManufacturerAvailability" AS ENUM ('UNCONFIRMED', 'AVAILABLE', 'AVAILABLE_ON_REQUEST', 'DISCONTINUED');
ALTER TABLE "product_variants" ADD COLUMN "manufacturerAvailability" "ManufacturerAvailability" NOT NULL DEFAULT 'UNCONFIRMED';

CREATE TYPE "CatalogueImportStatus" AS ENUM ('REVIEW', 'PARTIALLY_IMPORTED', 'COMPLETED', 'FAILED');
CREATE TYPE "CatalogueImportRowStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'IMPORTED', 'ERROR');
CREATE TYPE "CatalogueImportDecision" AS ENUM ('CREATE', 'UPDATE', 'REJECT');
CREATE TYPE "ProductImageRole" AS ENUM ('PRIMARY', 'SECONDARY', 'DETAIL', 'LIFESTYLE', 'COLOUR_SAMPLE');
CREATE TYPE "CatalogueImageConfidence" AS ENUM ('HIGH', 'MEDIUM', 'LOW');
CREATE TYPE "CatalogueImageReviewStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
CREATE TYPE "ImageRightsStatus" AS ENUM ('UNREVIEWED', 'VERIFIED', 'REJECTED');

CREATE TABLE "catalogue_imports" (
  "id" SERIAL NOT NULL,
  "sourceName" TEXT NOT NULL,
  "sourceType" TEXT NOT NULL,
  "sourceHash" TEXT NOT NULL,
  "sourceFileKey" TEXT,
  "status" "CatalogueImportStatus" NOT NULL DEFAULT 'REVIEW',
  "uploadError" TEXT,
  "uploadedById" INTEGER NOT NULL,
  "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  CONSTRAINT "catalogue_imports_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "catalogue_imports_sourceHash_uploadedAt_idx" ON "catalogue_imports"("sourceHash", "uploadedAt");
CREATE INDEX "catalogue_imports_status_uploadedAt_idx" ON "catalogue_imports"("status", "uploadedAt");
CREATE INDEX "catalogue_imports_uploadedById_uploadedAt_idx" ON "catalogue_imports"("uploadedById", "uploadedAt");
ALTER TABLE "catalogue_imports" ADD CONSTRAINT "catalogue_imports_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "product_images" ADD COLUMN "role" "ProductImageRole" NOT NULL DEFAULT 'SECONDARY';
ALTER TABLE "product_images" ADD COLUMN "approvalStatus" "CatalogueImageReviewStatus" NOT NULL DEFAULT 'APPROVED';
ALTER TABLE "product_images" ADD COLUMN "rightsStatus" "ImageRightsStatus" NOT NULL DEFAULT 'UNREVIEWED';
ALTER TABLE "product_images" ADD COLUMN "rightsNote" TEXT;
ALTER TABLE "product_images" ADD COLUMN "rightsReviewedAt" TIMESTAMP(3);
ALTER TABLE "product_images" ADD COLUMN "sourceImportImageId" INTEGER;

CREATE TABLE "catalogue_import_images" (
  "id" SERIAL NOT NULL,
  "importId" INTEGER NOT NULL,
  "sourceFileKey" TEXT NOT NULL,
  "thumbnailFileKey" TEXT NOT NULL,
  "sourceName" TEXT NOT NULL,
  "sourceDocumentKey" TEXT,
  "mimeType" TEXT NOT NULL,
  "sourcePage" INTEGER,
  "sourceSheet" TEXT,
  "extractionMetadata" JSONB NOT NULL,
  "proposedProductId" INTEGER,
  "proposedVariantId" INTEGER,
  "confidence" "CatalogueImageConfidence" NOT NULL DEFAULT 'LOW',
  "matchEvidence" JSONB NOT NULL,
  "reviewStatus" "CatalogueImageReviewStatus" NOT NULL DEFAULT 'PENDING',
  "rightsStatus" "ImageRightsStatus" NOT NULL DEFAULT 'UNREVIEWED',
  "rightsNote" TEXT,
  "reviewedById" INTEGER,
  "reviewedAt" TIMESTAMP(3),
  "rejectedReason" TEXT,
  CONSTRAINT "catalogue_import_images_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "catalogue_import_images_sourceFileKey_key" ON "catalogue_import_images"("sourceFileKey");
CREATE UNIQUE INDEX "catalogue_import_images_thumbnailFileKey_key" ON "catalogue_import_images"("thumbnailFileKey");
CREATE UNIQUE INDEX "product_images_sourceImportImageId_key" ON "product_images"("sourceImportImageId");
CREATE INDEX "catalogue_import_images_importId_reviewStatus_id_idx" ON "catalogue_import_images"("importId", "reviewStatus", "id");
CREATE INDEX "catalogue_import_images_proposedProductId_idx" ON "catalogue_import_images"("proposedProductId");
CREATE INDEX "catalogue_import_images_proposedVariantId_idx" ON "catalogue_import_images"("proposedVariantId");
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_sourceImportImageId_fkey" FOREIGN KEY ("sourceImportImageId") REFERENCES "catalogue_import_images"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "catalogue_import_images" ADD CONSTRAINT "catalogue_import_images_importId_fkey" FOREIGN KEY ("importId") REFERENCES "catalogue_imports"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "catalogue_import_images" ADD CONSTRAINT "catalogue_import_images_proposedProductId_fkey" FOREIGN KEY ("proposedProductId") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "catalogue_import_images" ADD CONSTRAINT "catalogue_import_images_proposedVariantId_fkey" FOREIGN KEY ("proposedVariantId") REFERENCES "product_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "catalogue_import_images" ADD CONSTRAINT "catalogue_import_images_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "catalogue_import_rows" (
  "id" SERIAL NOT NULL,
  "importId" INTEGER NOT NULL,
  "rowKey" TEXT NOT NULL,
  "sourceRows" JSONB NOT NULL,
  "extractedData" JSONB NOT NULL,
  "matchInfo" JSONB NOT NULL,
  "decision" "CatalogueImportDecision",
  "reviewedData" JSONB,
  "allowPossibleDuplicate" BOOLEAN NOT NULL DEFAULT false,
  "status" "CatalogueImportRowStatus" NOT NULL DEFAULT 'PENDING',
  "reviewedById" INTEGER,
  "reviewedAt" TIMESTAMP(3),
  "decisionNote" TEXT,
  "resultProductId" INTEGER,
  "error" TEXT,
  "importedAt" TIMESTAMP(3),
  CONSTRAINT "catalogue_import_rows_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "catalogue_import_rows_importId_rowKey_key" ON "catalogue_import_rows"("importId", "rowKey");
CREATE INDEX "catalogue_import_rows_importId_status_id_idx" ON "catalogue_import_rows"("importId", "status", "id");
CREATE INDEX "catalogue_import_rows_resultProductId_idx" ON "catalogue_import_rows"("resultProductId");
ALTER TABLE "catalogue_import_rows" ADD CONSTRAINT "catalogue_import_rows_importId_fkey" FOREIGN KEY ("importId") REFERENCES "catalogue_imports"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "catalogue_import_rows" ADD CONSTRAINT "catalogue_import_rows_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "catalogue_import_rows" ADD CONSTRAINT "catalogue_import_rows_resultProductId_fkey" FOREIGN KEY ("resultProductId") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;
