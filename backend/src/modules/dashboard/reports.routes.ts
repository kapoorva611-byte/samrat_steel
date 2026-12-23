import { Router } from "express";
import { prisma } from "../../db.js";
import { requirePermission } from "../../middleware/auth.js";
import { AppError } from "../../errors.js";
import { Prisma } from "../../generated/prisma/client.js";
import { visibleGodownIds } from "../inventory/godownAccess.js";
import { backupStatus } from "../../scripts/backupStatus.js";

export const reportsRouter = Router();
const admin = requirePermission("stock.manage");

reportsRouter.get("/operations", requirePermission("stock.view"), async (req,res) => {
  const user = req.user!;
  const scope = await visibleGodownIds(user);
  const all = scope === null;
  const transfer = user.permissions.includes("stock.transfer");
  const count = user.permissions.includes("stock.request");
  const subset = scope ?? [];
  const [requests, receipts, outgoing, incoming, deliveries, arrivals, backup] = await Promise.all([
    all ? prisma.stockRequest.count({where:{status:"PENDING"}}) : 0,
    all ? prisma.goodsReceipt.count({where:{status:"PENDING"}}) : 0,
    transfer ? prisma.stockTransfer.count({where:{status:"INITIATED",...(!all && {fromGodownId:{in:subset}})}}) : 0,
    transfer ? prisma.stockTransfer.count({where:{status:{in:["IN_TRANSIT","PARTIALLY_RECEIVED"]},...(!all && {toGodownId:{in:subset}})}}) : 0,
    count && !all ? prisma.purchaseInvoice.count({where:{
      status:{in:["OPEN","PARTIALLY_RECEIVED"]},destinationGodownId:{in:subset},receipts:{none:{status:"PENDING"}},
    }}) : 0,
    prisma.stockMovement.findMany({
      where:{reason:{in:["RECEIPT","TRANSFER_IN"]},quantityChange:{gt:0},...(!all && { godownId:{in:subset} })},
      orderBy:[{createdAt:"desc"},{id:"desc"}],take:4,
      select:{id:true,createdAt:true,quantityChange:true,godown:{select:{name:true}},
        variant:{select:{sku:true,product:{select:{name:true}}}}},
    }),
    all ? backupStatus() : null,
  ]);
  res.json({requests,receipts,outgoing,incoming,deliveries,arrivals,backup});
});

function offset(value:unknown) {
  const n = Number(value ?? 1);
  if (!Number.isSafeInteger(n) || n < 1 || n > 100000) throw new AppError("Invalid page");
  return (n-1)*50;
}

reportsRouter.get("/slow", admin, async (req,res)=>{
  const days = Number(req.query.days ?? 90);
  if (![30,60,90,180].includes(days)) throw new AppError("Choose a valid number of days");
  // Require actual sale history for this exact variant and location. A recent arrival restarts observation.
  const rows = await prisma.$queryRaw<unknown[]>`
    WITH history AS (
      SELECT "variantId","godownId",
        max("createdAt") FILTER(WHERE reason='SALE' AND "quantityChange"<0) sold,
        max("createdAt") FILTER(WHERE "quantityChange">0) arrived
      FROM stock_movements GROUP BY 1,2
    )
    SELECT v.sku,p.name,b.name brand,g.name location,l.quantity,
      to_char(h.sold+interval '330 minutes','YYYY-MM-DD') AS "lastSale",
      (current_timestamp AT TIME ZONE 'Asia/Kolkata')::date - (h.sold+interval '330 minutes')::date AS days
    FROM history h JOIN stock_levels l USING ("variantId","godownId")
    JOIN godowns g ON g.id=l."godownId" JOIN product_variants v ON v.id=l."variantId"
    JOIN products p ON p.id=v."productId" JOIN brands b ON b.id=p."brandId"
    WHERE l.quantity>0 AND g."isActive" AND h.sold IS NOT NULL
      AND greatest(h.sold,h.arrived,v."createdAt",l."countedAt") <= (now() AT TIME ZONE 'UTC') - ${days}::int * interval '1 day'
    ORDER BY days DESC, v.id,g.id LIMIT 51 OFFSET ${offset(req.query.page)}`;
  res.json({items:rows.slice(0,50),more:rows.length>50});
});

reportsRouter.get("/suggested",admin,requirePermission("purchases.manage"),async(req,res)=>{
  const filter = req.query.supplier;
  const id = Number(filter);
  if(filter!==undefined && (!Number.isInteger(id)||id<0||id>2147483647))throw new AppError("Invalid supplier");
  const rows = await prisma.$queryRaw<unknown[]>`
    WITH balance AS (
      SELECT "variantId",sum(quantity) units FROM stock_levels GROUP BY 1
    ), delivery AS (
      SELECT r."invoiceLineId",sum(r."physicallyReceivedQty") qty
      FROM goods_receipt_lines r JOIN goods_receipts g ON g.id=r."goodsReceiptId"
      WHERE g.status='APPROVED' GROUP BY 1
    ), resolved AS (
      SELECT "invoiceLineId",sum("quantityResolved") qty FROM purchase_invoice_resolutions GROUP BY 1
    ), invoices AS (
      SELECT l."variantId",i."supplierId",i."createdAt",i.id,
        CASE WHEN i.status IN ('OPEN','PARTIALLY_RECEIVED') THEN
          greatest(0,l."invoiceQuantity"-coalesce(d.qty,0)-coalesce(r.qty,0)) ELSE 0 END pending
      FROM purchase_invoice_lines l JOIN purchase_invoices i ON i.id=l."invoiceId"
      LEFT JOIN delivery d ON d."invoiceLineId"=l.id LEFT JOIN resolved r ON r."invoiceLineId"=l.id
      WHERE l."variantId" IS NOT NULL AND l."lineType"='STOCK'
    ), orders AS (
      SELECT "variantId",sum(pending) pending,
        (array_agg("supplierId" ORDER BY (pending>0) DESC,"createdAt" DESC,id DESC))[1] supplier
      FROM invoices GROUP BY 1
    ), preferred AS (
      SELECT "variantId",min("supplierId") supplier FROM supplier_product_mappings
      GROUP BY 1 HAVING count(distinct "supplierId")=1
    ), candidates AS (
      SELECT v.id, v.sku,v.colour,v."colourCode",v.size,p.name,b.name brand,v."reorderLevel",
        coalesce(s.id,0) AS "supplierId",s.name supplier,coalesce(a.units,0)::float8 AS available,
        coalesce(o.pending,0)::float8 AS outstanding,
        greatest(0,greatest(1,v."reorderLevel")-coalesce(a.units,0)-coalesce(o.pending,0))::float8 AS suggested
      FROM product_variants v JOIN products p ON p.id=v."productId" JOIN brands b ON b.id=p."brandId"
      LEFT JOIN balance a ON a."variantId"=v.id LEFT JOIN orders o ON o."variantId"=v.id
      LEFT JOIN preferred m ON m."variantId"=v.id
      LEFT JOIN suppliers s ON s.id=coalesce(o.supplier,m.supplier) AND s."isActive"
      WHERE p."isActive" AND v."isActive" AND (o.pending>0 OR
        (v."manufacturerAvailability"<>'DISCONTINUED' AND
          (v."reorderLevel">coalesce(a.units,0) OR (coalesce(a.units,0)=0 AND
            EXISTS(SELECT 1 FROM stock_movements t WHERE t."variantId"=v.id AND t."quantityChange">0)))))
    )
    SELECT * FROM candidates ${filter===undefined ? Prisma.empty : Prisma.sql`WHERE "supplierId"=${id}`}
    ORDER BY supplier NULLS LAST,name,id LIMIT 51 OFFSET ${offset(req.query.page)}`;
  res.json({items:rows.slice(0,50),more:rows.length>50});
});
