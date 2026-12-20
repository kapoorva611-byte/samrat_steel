ALTER TABLE "suppliers" ADD COLUMN "address" TEXT;
ALTER TABLE "suppliers" ADD COLUMN "phone" TEXT;
ALTER TABLE "suppliers" ADD COLUMN "email" TEXT;
ALTER TABLE "suppliers" ADD COLUMN "gstin" TEXT;
CREATE UNIQUE INDEX "suppliers_gstin_key" ON "suppliers"("gstin");
