ALTER TABLE "stock_requests"
  DROP CONSTRAINT "stock_requests_approved_quantity_positive";

ALTER TABLE "stock_requests"
  ADD CONSTRAINT "stock_requests_approved_quantity_non_negative"
  CHECK ("approvedQuantity" IS NULL OR "approvedQuantity" >= 0);
