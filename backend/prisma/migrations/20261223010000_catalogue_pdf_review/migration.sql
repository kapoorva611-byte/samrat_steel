ALTER TABLE "catalogue_imports" ADD COLUMN "pdfProgress" JSONB;
ALTER TABLE "brand_colours" ADD COLUMN "swatchImageId" INTEGER REFERENCES "catalogue_import_images"("id") ON DELETE SET NULL ON UPDATE CASCADE;
