ALTER TABLE "stock_requests"
  DROP CONSTRAINT "stock_requests_quantity_positive";

ALTER TABLE "stock_requests"
  ADD CONSTRAINT "stock_requests_quantity_non_negative" CHECK ("quantity" >= 0);
