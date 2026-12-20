CREATE TYPE "LocationType" AS ENUM ('GODOWN', 'SHOWROOM');
CREATE TYPE "StockRequestSource" AS ENUM ('MANUAL', 'CUSTOMER_RETURN');

ALTER TABLE "godowns" ADD COLUMN "type" "LocationType" NOT NULL DEFAULT 'GODOWN';
ALTER TABLE "stock_requests" ADD COLUMN "source" "StockRequestSource" NOT NULL DEFAULT 'MANUAL';
ALTER TABLE "stock_requests" ADD COLUMN "damagedQuantity" INTEGER NOT NULL DEFAULT 0;
