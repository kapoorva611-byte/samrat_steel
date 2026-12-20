ALTER TABLE "catalogue_import_images" ADD COLUMN "replacementFileKey" TEXT;
ALTER TABLE "catalogue_import_images" ADD COLUMN "contentHash" TEXT NOT NULL DEFAULT '';
ALTER TABLE "catalogue_import_images" ADD COLUMN "duplicateOfImageId" INTEGER;

CREATE INDEX "catalogue_import_images_importId_contentHash_idx" ON "catalogue_import_images"("importId", "contentHash");
CREATE INDEX "catalogue_import_images_duplicateOfImageId_idx" ON "catalogue_import_images"("duplicateOfImageId");
ALTER TABLE "catalogue_import_images" ADD CONSTRAINT "catalogue_import_images_duplicateOfImageId_fkey" FOREIGN KEY ("duplicateOfImageId") REFERENCES "catalogue_import_images"("id") ON DELETE SET NULL ON UPDATE CASCADE;
