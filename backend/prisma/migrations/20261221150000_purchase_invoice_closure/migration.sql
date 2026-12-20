ALTER TABLE "purchase_invoices" ADD COLUMN "closedAt" TIMESTAMP(3);
ALTER TABLE "purchase_invoices" ADD COLUMN "closedById" INTEGER;
ALTER TABLE "purchase_invoices" ADD COLUMN "closureNote" TEXT;
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
