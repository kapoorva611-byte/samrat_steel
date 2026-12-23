-- The normalized key already enforces uniqueness by supplier. New dated bills
-- include the financial year in that key. Keep a lookup index for older bills.
CREATE INDEX "purchase_invoices_supplierId_invoiceNumber_idx"
  ON "purchase_invoices" ("supplierId", "invoiceNumber");
DROP INDEX IF EXISTS "purchase_invoices_supplierId_invoiceNumber_key";
