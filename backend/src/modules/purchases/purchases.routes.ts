import { Router } from "express";
import { prisma } from "../../db.js";
import { requireAnyPermission, requirePermission } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { assertAssignedGodown, isStockAdmin, visibleGodownIds } from "../inventory/godownAccess.js";
import { closePurchaseInvoice, createInvoice, createSupplier, decideGoodsReceipt, submitGoodsReceipt } from "./purchase.service.js";
import { goodsReceiptDecisionSchema, goodsReceiptSchema, invoiceClosureSchema, invoiceSchema, supplierSchema } from "./purchase.schemas.js";

export const purchasesRouter = Router();

purchasesRouter.get("/suppliers", requireAnyPermission("purchases.manage", "stock.request"), async (_req, res) => {
  res.json(await prisma.supplier.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }));
});

purchasesRouter.post("/suppliers", requirePermission("purchases.manage"), validateBody(supplierSchema), async (req, res) => {
  res.status(201).json(await createSupplier(req.body.name));
});

purchasesRouter.get("/invoices", requireAnyPermission("purchases.manage", "stock.request"), async (_req, res) => {
  const invoices = await prisma.purchaseInvoice.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      supplier: true,
      recordedBy: { select: { id: true, name: true } },
      closedBy: { select: { id: true, name: true } },
      lines: { include: { variant: { include: { product: true } }, receiptLines: { where: { goodsReceipt: { status: { in: ["APPROVED", "PENDING"] } } }, select: { physicallyReceivedQty: true, approvedQty: true, damagedQty: true, rejectedQty: true, shortageQty: true, goodsReceipt: { select: { status: true } } } } } },
    },
  });
  res.json(invoices.map((invoice) => ({
    ...invoice,
    lines: invoice.lines.map((line) => ({
      ...line,
      approvedPhysicalQuantity: line.receiptLines.filter((receipt) => receipt.goodsReceipt.status === "APPROVED").reduce((total, receipt) => total + receipt.physicallyReceivedQty, 0),
      approvedStockQuantity: line.receiptLines.reduce((total, receipt) => total + (receipt.approvedQty ?? 0), 0),
      pendingPhysicalQuantity: line.receiptLines.filter((receipt) => receipt.goodsReceipt.status === "PENDING").reduce((total, receipt) => total + receipt.physicallyReceivedQty, 0),
      outstandingQuantity: Math.max(0, line.invoiceQuantity - line.receiptLines.reduce((total, receipt) => total + receipt.physicallyReceivedQty, 0)),
      hasDiscrepancy: line.receiptLines.some((receipt) => receipt.shortageQty > 0 || receipt.damagedQty > 0 || receipt.rejectedQty > 0) || line.receiptLines.reduce((total, receipt) => total + receipt.physicallyReceivedQty, 0) < line.invoiceQuantity,
      receiptLines: undefined,
    })),
  })));
});

purchasesRouter.post("/invoices", requirePermission("purchases.manage"), validateBody(invoiceSchema), async (req, res) => {
  res.status(201).json(await createInvoice({ ...req.body, userId: req.user!.id }));
});

purchasesRouter.post("/invoices/:id/close", requirePermission("purchases.manage"), validateBody(invoiceClosureSchema), async (req, res) => {
  const invoiceId = Number(req.params.id);
  if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0) return res.status(400).json({ error: "Invalid invoice id" });
  res.json(await closePurchaseInvoice({ invoiceId, userId: req.user!.id, reason: req.body.reason }));
});

purchasesRouter.post("/invoices/:id/receipts", requirePermission("stock.request"), validateBody(goodsReceiptSchema), async (req, res) => {
  const invoiceId = Number(req.params.id);
  if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0) return res.status(400).json({ error: "Invalid invoice id" });
  await assertAssignedGodown(req.user!, req.body.godownId);
  res.status(201).json(await submitGoodsReceipt({ ...req.body, invoiceId, userId: req.user!.id }));
});

purchasesRouter.get("/receipts", requireAnyPermission("stock.request", "stock.manage"), async (req, res) => {
  const allowed = isStockAdmin(req.user!) ? null : await visibleGodownIds(req.user!);
  const receipts = await prisma.goodsReceipt.findMany({
    where: allowed === null ? {} : { godownId: { in: allowed ?? [] } },
    orderBy: { submittedAt: "desc" },
    include: { invoice: { include: { supplier: true } }, godown: true, submittedBy: { select: { id: true, name: true } }, decidedBy: { select: { id: true, name: true } }, lines: { include: { invoiceLine: { include: { variant: { include: { product: true } } } } } } },
  });
  res.json(receipts);
});

purchasesRouter.post("/receipts/:id/decision", requirePermission("stock.manage"), validateBody(goodsReceiptDecisionSchema), async (req, res) => {
  const receiptId = Number(req.params.id);
  if (!Number.isSafeInteger(receiptId) || receiptId <= 0) return res.status(400).json({ error: "Invalid receipt id" });
  res.json(await decideGoodsReceipt({ ...req.body, receiptId, userId: req.user!.id }));
});
