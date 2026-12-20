-- CreateEnum
CREATE TYPE "ProductImageKind" AS ENUM ('PHOTO', 'COLOUR_SAMPLE');

-- AlterTable
ALTER TABLE "product_images" ADD COLUMN     "kind" "ProductImageKind" NOT NULL DEFAULT 'PHOTO';

-- AlterTable
ALTER TABLE "product_variants" ADD COLUMN     "colourCode" TEXT,
ADD COLUMN     "dimensions" JSONB,
ADD COLUMN     "specifications" JSONB,
ADD COLUMN     "swatchHex" TEXT;

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "dimensions" JSONB,
ADD COLUMN     "modelCode" TEXT,
ADD COLUMN     "series" TEXT,
ADD COLUMN     "specifications" JSONB;

-- CreateTable
CREATE TABLE "brand_colours" (
    "id" SERIAL NOT NULL,
    "brandId" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "shortCode" TEXT,
    "name" TEXT,
    "swatchHex" TEXT,
    "sourceNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "brand_colours_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "brand_colours_brandId_idx" ON "brand_colours"("brandId");

-- CreateIndex
CREATE UNIQUE INDEX "brand_colours_brandId_code_key" ON "brand_colours"("brandId", "code");

-- CreateIndex
CREATE INDEX "product_images_variantId_kind_idx" ON "product_images"("variantId", "kind");

-- AddForeignKey
ALTER TABLE "brand_colours" ADD CONSTRAINT "brand_colours_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "brands"("id") ON DELETE CASCADE ON UPDATE CASCADE;
