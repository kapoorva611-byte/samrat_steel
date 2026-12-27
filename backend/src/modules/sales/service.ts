import { logActivity } from "../../activity.js";
import { createHash } from "node:crypto";
import { Prisma, type SalesDocument, type SalesLine } from "../../generated/prisma/client.js";
import { prisma } from "../../db.js";
import { AppError } from "../../errors.js";
import { submitCustomerReturn, takeAvailable } from "../inventory/stock.service.js";
import { assignedGodownIds } from "../inventory/godownAccess.js";
import {
  D,
  calculate,
  settingsSchema,
  ensure,
  today,
  money,
  id,
  amount,
  payment,
  method,
  customerSchema,
  type Form,
  type Item,
  type Settings,
  type Snapshot,
} from "./pricing.js";
import { z } from "zod";

export type Tx = Prisma.TransactionClient;
export type Actor = NonNullable<Express.Request["user"]>;
export function isAdmin(u: Actor) {
  return u.role === "Admin";
}
export function adminOnly(u: Actor) {
  ensure(isAdmin(u), "Only Admin can do this", 403);
}
export const json = (v: unknown): Prisma.InputJsonObject => JSON.parse(JSON.stringify(v));
export async function scope(u: Actor) {
  return isAdmin(u) ? {} : { godownId: { in: await assignedGodownIds(u.id) } };
}
export async function location(db: Tx, u: Actor, godownId: number) {
  const place = await db.godown.findFirst({
    where: { id: godownId, isActive: true, ...(!isAdmin(u) && { assignments: { some: { userId: u.id } } }) },
  });
  ensure(place, "Choose an assigned, active location", 403);
  return place;
}
export async function settings(db: Tx) {
  return settingsSchema.parse((await db.salesSettings.findFirst({ orderBy: { id: "desc" } }))?.data ?? {});
}

export async function products(tx: Tx, godownId: number, ids?: number[], search = ""): Promise<Item[]> {
  const terms = ids ? [] : search.trim().split(/\s+/).filter(Boolean).slice(0, 8);
  // Catalogue imports often store only a manufacturer's code on the variant.
  // A name is searchable only for the matching brand and code.
  const namedColours = terms.length
    ? await tx.brandColour.findMany({
        where: { OR: terms.map((term) => ({ name: { contains: term, mode: "insensitive" as const } })) },
        select: { brandId: true, code: true, name: true },
      })
    : [];
  const rows = await tx.productVariant.findMany({
    where: {
      isActive: true,
      product: { isActive: true },
      ...(ids
        ? { id: { in: ids } }
        : {
            AND: terms.map((term) => {
              const like = { contains: term, mode: "insensitive" as const };
              // A short search can match many shades. Use one condition per brand.
              const codesByBrand = new Map<number, string[]>();
              const lower = term.toLowerCase();
              for (const c of namedColours) {
                if (!c.name?.toLowerCase().includes(lower)) continue;
                const codes = codesByBrand.get(c.brandId);
                if (codes) codes.push(c.code);
                else codesByBrand.set(c.brandId, [c.code]);
              }
              return {
                OR: [
                  { sku: like },
                  { size: like },
                  { colour: like },
                  { colourCode: like },
                  ...Array.from(codesByBrand, ([brandId, codes]) => ({
                    product: { brandId },
                    colourCode: { in: codes },
                    OR: [{ colour: null }, { colour: "" }],
                  })),
                  {
                    product: {
                      OR: [
                        { name: like },
                        { modelCode: like },
                        { brand: { name: like } },
                        { category: { name: like } },
                      ],
                    },
                  },
                ],
              };
            }),
          }),
    },
    orderBy: { id: "asc" },
    take: ids?.length ?? 24,
    select: {
      id: true,
      sku: true,
      size: true,
      colour: true,
      colourCode: true,
      swatchHex: true,
      listPrice: true,
      product: {
        select: {
          name: true,
          modelCode: true,
          brand: { select: { id: true, name: true } },
          images: {
            where: {
              approvalStatus: "APPROVED",
              OR: [
                { kind: "PHOTO" },
                { kind: "COLOUR_SAMPLE", sourceImportImageId: null },
                {
                  kind: "COLOUR_SAMPLE",
                  sourceImportImage: { reviewStatus: "APPROVED", rightsStatus: "VERIFIED" },
                },
              ],
            },
            select: { variantId: true, id: true, kind: true },
            orderBy: { isPrimary: "desc" },
          },
        },
      },
      stockMovements: { where: { godownId }, select: { id: true }, orderBy: { id: "desc" }, take: 1 },
      stockLevels: {
        where: { godownId },
        select: { quantity: true, reserved: true, countedAt: true, updatedAt: true },
      },
    },
  });
  const codes = [...new Set(rows.flatMap((v) => (v.colourCode ? [v.colourCode] : [])))];
  const palette = codes.length
    ? await tx.brandColour.findMany({
        where: { brandId: { in: [...new Set(rows.map((v) => v.product.brand.id))] }, code: { in: codes } },
        select: {
          id: true,
          brandId: true,
          code: true,
          name: true,
          swatchHex: true,
          swatchImage: { select: { reviewStatus: true, rightsStatus: true } },
        },
      })
    : [];
  const byCode = new Map(palette.map((c) => [c.brandId + "/" + c.code, c]));
  return rows.map((v) => {
    const p = v.product,
      l = v.stockLevels[0];
    const match = v.colourCode ? byCode.get(p.brand.id + "/" + v.colourCode) : undefined;
    const known =
      match && (!v.colour || v.colour.toLowerCase() === match.name?.toLowerCase()) ? match : undefined;
    const name = v.colour || known?.name || null;
    const sampleImageId =
      p.images.find((i) => i.kind === "COLOUR_SAMPLE" && i.variantId === v.id)?.id ?? null;
    const library =
      known?.swatchImage?.reviewStatus === "APPROVED" && known.swatchImage.rightsStatus === "VERIFIED"
        ? { brandId: p.brand.id, id: known.id }
        : null;
    const hex = v.swatchHex || known?.swatchHex || null;
    const photos = p.images.filter((i) => i.kind === "PHOTO");
    return {
      id: v.id,
      physicalQty: l?.quantity ?? 0,
      held: l?.reserved ?? 0,
      counted: !!(l?.quantity || l?.countedAt || v.stockMovements.length),
      version: [
        l?.updatedAt.getTime() ?? "-",
        l?.quantity ?? 0,
        l?.reserved ?? 0,
        v.stockMovements[0]?.id ?? 0,
      ].join("/"),
      name: p.name,
      model: [p.brand.name, p.modelCode].filter(Boolean).join(" · "),
      option: [name, v.colourCode, v.size].filter(Boolean).join(" · "),
      swatch:
        name || v.colourCode || sampleImageId || hex || library
          ? { name, code: v.colourCode, sampleImageId, library, hex }
          : null,
      sku: v.sku,
      price: v.listPrice?.toFixed(2) ?? null,
      imageId: (photos.find((i) => i.variantId === v.id) ?? photos.find((i) => !i.variantId))?.id ?? null,
      available: l ? l.quantity - l.reserved : 0,
    };
  });
}
export async function preview(db: Tx, user: Actor, form: Form, finalising = false) {
  const place = await location(db, user, form.godownId);
  if (!finalising && form.customerId) {
    ensure(
      await db.customer.findFirst({
        where: { id: form.customerId, godownId: place.id },
        select: { id: true },
      }),
      "Choose a customer at this location",
      403,
    );
  }
  const config = await settings(db);
  const catalog = await products(
    db,
    place.id,
    form.items.flatMap((i) => (i.variantId ? [i.variantId] : [])),
  );
  if (!finalising && form.sourceId && form.kind === "BILL") {
    const reserved = await db.salesLine.findMany({
      where: {
        documentId: form.sourceId,
        document: { kind: "ORDER", status: "PENDING", godownId: form.godownId },
      },
      select: { variantId: true, reserved: true },
    });
    for (const item of catalog) {
      const own = reserved.find((l) => l.variantId === item.id)?.reserved ?? 0;
      item.available += own;
      item.held -= own;
    }
  }
  const totals = calculate(form, catalog, config, isAdmin(user));
  return { config, totals, location: place.name };
}

export type Key = { requestKey: string; fingerprint: string };
export function keyFor(user: Actor, key: string | undefined, payload: unknown): Key {
  ensure(key && /^[a-z0-9-]{16,80}$/i.test(key), "A unique submission key is required");
  return {
    requestKey: user.id + ":" + key,
    fingerprint: createHash("sha256").update(JSON.stringify(payload)).digest("hex"),
  };
}
export async function lockKey(tx: Tx, key: string) {
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${key},0))`;
}
export async function once(user: Actor, key: Key, op: (tx: Tx) => Promise<number>) {
  return prisma.$transaction(
    async (tx) => {
      await lockKey(tx, key.requestKey);
      const prior = await tx.salesEvent.findUnique({
        where: { requestKey: key.requestKey },
        include: { document: true },
      });
      if (prior) {
        await location(tx, user, prior.document.godownId);
        ensure(key.fingerprint === prior.fingerprint, "Already saved. Open the original document.", 409);
        return prior.documentId;
      }
      return op(tx);
    },
    { timeout: 30000, maxWait: 10000 },
  );
}
async function getLocked(tx: Tx, u: Actor, docId: number) {
  await tx.$queryRaw`SELECT id FROM sales_documents WHERE id=${docId} FOR UPDATE`;
  const doc = await tx.salesDocument.findUnique({
    where: { id: docId },
    include: { lines: { orderBy: { variantId: "asc" } } },
  });
  ensure(doc, "Document not found", 404);
  await location(tx, u, doc.godownId);
  return doc;
}
type Entry = { amount: string; method: string; reference: string };
export async function record(
  tx: Tx,
  user: Actor,
  doc: SalesDocument,
  action: string,
  details: unknown,
  key?: Key,
  entry?: Entry,
) {
  await tx.salesEvent.create({
    data: {
      documentId: doc.id,
      userId: user.id,
      action,
      balance: doc.balance,
      details: json({ ...json(details), actor: { id: user.id, name: user.name, role: user.role } }),
      ...(entry && {
        amount: entry.amount,
        method: entry.method,
        reference: entry.reference.trim().toUpperCase() || null,
      }),
      ...key,
    },
  });
}
export async function nextNumber(
  tx: Tx,
  kind: Form["kind"] | "RECEIPT" | "OPENING",
  config: Settings,
  date: Date,
) {
  const day = today(date);
  const year = Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) < config.startMonth ? 1 : 0);
  const prefix =
    kind === "BILL"
      ? config.billPrefix
      : kind === "QUOTE"
        ? config.quotePrefix
        : kind === "RECEIPT"
          ? "RC"
          : kind === "OPENING"
            ? "OB"
            : "SO";
  const series = prefix + "/" + String(year).slice(2) + String(year + 1).slice(2);
  const [counter] = await tx.$queryRaw<
    { value: number }[]
  >`INSERT INTO sales_counters(series,value) VALUES (${series},1)
   ON CONFLICT(series) DO UPDATE SET value=sales_counters.value+1 RETURNING value`;
  return series + "/" + String(counter!.value).padStart(5, "0");
}
async function lockLevels(tx: Tx, godownId: number, ids: number[]) {
  if (!ids.length) return;
  await tx.$queryRaw`SELECT id FROM product_variants WHERE id=ANY(${ids}::int[]) ORDER BY id FOR SHARE`;
  await tx.$queryRaw`SELECT "variantId" FROM stock_levels WHERE "godownId"=${godownId} AND "variantId"=ANY(${ids}::int[]) ORDER BY "variantId" FOR UPDATE`;
}
async function shortage(tx: Tx, u: Actor, variantId: number, godownId: number, name: string): Promise<never> {
  const levels = await tx.stockLevel.findMany({
    where: {
      variantId,
      godown: { isActive: true, ...(!isAdmin(u) && { assignments: { some: { userId: u.id } } }) },
    },
    select: { godownId: true, quantity: true, reserved: true, godown: { select: { name: true } } },
  });
  const here = levels.find((l) => l.godownId === godownId);
  const elsewhere = levels
    .filter((l) => l.godownId !== godownId && l.quantity > l.reserved)
    .map((l) => l.godown.name + " (" + (l.quantity - l.reserved) + ")");
  throw new AppError(
    name +
      " — only " +
      (here ? here.quantity - here.reserved : 0) +
      " available here. " +
      (elsewhere.length
        ? "Also available at " + elsewhere.join(", ")
        : "Reduce quantity or save a quotation."),
    409,
  );
}
async function movement(tx: Tx, u: Actor, doc: SalesDocument, variantId: number, qty: number) {
  await tx.stockMovement.create({
    data: {
      godownId: doc.godownId,
      variantId,
      quantityChange: -qty,
      reason: "SALE",
      referenceType: "SALES_INVOICE",
      referenceId: String(doc.id),
      note: doc.number,
      createdById: u.id,
    },
  });
}
async function release(tx: Tx, doc: SalesDocument & { lines: SalesLine[] }) {
  for (const l of doc.lines)
    if (l.reserved) {
      const changed = await tx.stockLevel.updateMany({
        where: { variantId: l.variantId!, godownId: doc.godownId, reserved: { gte: l.reserved } },
        data: { reserved: { decrement: l.reserved } },
      });
      ensure(changed.count, "Check reserved stock", 409);
    }
  await tx.salesLine.updateMany({
    where: { documentId: doc.id, reserved: { gt: 0 } },
    data: { reserved: 0 },
  });
}
export async function addCustomer(tx: Tx, u: Actor, godownId: number, buyer: Form["buyer"]) {
  const place = await location(tx, u, godownId);
  ensure(buyer.name || buyer.business, "Enter the customer name");
  const customer = await tx.customer.create({
    data: {
      ...buyer,
      phone: buyer.phone || null,
      name: buyer.name || buyer.business,
      createdById: u.id,
      godownId,
    },
  });
  await logActivity(tx, u, {
    action: "CUSTOMER_CREATED",
    targetId: customer.id,
    details: { name: customer.name, location: place.name },
  });
  return customer;
}

export function issue(u: Actor, form: Form, key: Key, expected?: string) {
  return once(u, key, async (tx) => {
    const { kind, godownId } = form;
    await location(tx, u, godownId);
    if (form.customerId) await lockCustomer(tx, u, form.customerId);
    const source = form.sourceId ? await getLocked(tx, u, form.sourceId) : null;
    if (source) {
      ensure(source.godownId === godownId, "Keep the original location", 403);
      ensure(
        (source.kind === "QUOTE" && ["SENT", "ACCEPTED"].includes(source.status)) ||
          (source.kind === "ORDER" && source.status === "PENDING" && kind === "BILL"),
        "Already converted or unavailable",
        409,
      );
      ensure(
        kind === "QUOTE" || !source.validUntil || source.validUntil >= today(),
        "Revise the expired quotation first",
      );
      ensure(!source.customerId || source.customerId === form.customerId, "Keep the original customer");
    }
    const ids = form.items.map((i) => i.variantId);
    if (kind !== "QUOTE") {
      await lockLevels(tx, godownId, [
        ...new Set([...ids, ...(source?.lines.flatMap((l) => (l.variantId ? [l.variantId] : [])) ?? [])]),
      ]);
      if (source?.kind === "ORDER") await release(tx, source);
    }
    const summary = await preview(tx, u, form, true);
    const { config, totals } = summary;
    ensure(
      !expected || new D(expected).equals(totals.total),
      "Price settings changed. Check the total again.",
      409,
    );
    for (const line of [...totals.lines].sort((a, b) => a.id - b.id)) {
      if (!line.untracked && line.physical === undefined) continue;
      ensure(form.manualConfirmed && form.manualReason, "Confirm the physical check and enter the reason");
      ensure(
        line.stockVersion === line.version,
        "Stock changed. Check the new quantities before confirming.",
        409,
      );
      const shortage = line.quantity - line.available;
      ensure(shortage > 0, "Use recorded stock when it is available");
      if (line.untracked) {
        ensure(line.untracked === shortage, "Only the unreserved stock shortage can be billed as unrecorded");
        continue;
      }
      const physical = line.physical!;
      ensure(physical >= line.quantity + line.held, "The count must cover this sale and all reserved pieces");
      const change = physical - line.physicalQty;
      // Existing rows were locked in variant order. An absent row may be concurrently initialised.
      if (line.version.startsWith("-/")) {
        const inserted = await tx.stockLevel.createMany({
          data: [{ variantId: line.id, godownId, quantity: physical, countedAt: new Date() }],
          skipDuplicates: true,
        });
        ensure(inserted.count === 1, "This item was counted by someone else. Check stock again.", 409);
      } else {
        const changed = await tx.stockLevel.updateMany({
          where: { variantId: line.id, godownId, quantity: line.physicalQty, reserved: line.held },
          data: { quantity: { increment: change }, countedAt: new Date() },
        });
        ensure(changed.count === 1, "Stock changed. Check the count again.", 409);
      }
      await tx.stockMovement.create({
        data: {
          variantId: line.id,
          godownId,
          createdById: u.id,
          reason: "ADJUSTMENT",
          quantityChange: change,
          note: form.manualReason,
          referenceType: line.counted ? "SALE_CORRECTION" : "SALE_OPENING",
          referenceId: key.requestKey,
        },
      });
    }
    if (kind === "QUOTE") ensure(form.validUntil >= today(), "Choose a valid quotation expiry");
    ensure(new D(form.advance).lte(totals.total), "Advance exceeds the total");
    let customerId = form.customerId;
    if (customerId) {
      const customer = await tx.customer.findFirst({ where: { id: customerId, godownId } });
      ensure(customer, "Choose a customer at this location", 403);
      form.buyer = customerSchema.parse({ ...customer, phone: customer.phone ?? "" });
    }
    const advances =
      kind === "BILL" && customerId
        ? await tx.salesDocument.findMany({
            where: { customerId, kind: "RECEIPT", credit: { gt: 0 } },
            orderBy: { id: "asc" },
          })
        : [];
    const available = advances.reduce((n, d) => n.plus(d.credit), new D(0));
    const advanceUsed = D.min(totals.balance, available);
    if (form.expectedAdvance !== undefined)
      ensure(
        advanceUsed.equals(form.expectedAdvance) &&
          D.min(available, totals.total).equals(form.expectedAdvance),
        "Customer advance changed. Check the balance again.",
        409,
      );
    totals.balance = money(new D(totals.balance).minus(advanceUsed));
    const credit = new D(totals.balance).gt(0);
    if (credit && !customerId)
      ensure(
        (form.buyer.name || form.buyer.business) && form.buyer.phone,
        "Enter a customer name and phone for credit",
      );
    if (!customerId && (credit || form.saveCustomer))
      customerId = (await addCustomer(tx, u, godownId, form.buyer)).id;
    const immediate = kind === "BILL" && !form.deferred;
    const lines: Prisma.SalesLineCreateWithoutDocumentInput[] = [];
    for (const line of totals.lines) {
      const tracked = line.quantity - line.untracked;
      let reserved = 0;
      if (kind !== "QUOTE" && tracked) {
        const variant = line.variantId;
        if (immediate) {
          if (!(await takeAvailable(tx, variant, godownId, tracked)))
            await shortage(tx, u, variant, godownId, line.name);
        } else {
          reserved = kind === "ORDER" ? Math.min(tracked, line.available) : tracked;
          if (reserved) {
            const count =
              await tx.$executeRaw`UPDATE stock_levels SET reserved=reserved+${reserved}::int,"updatedAt"=now()
        WHERE "variantId"=${variant} AND "godownId"=${godownId} AND quantity-reserved>=${reserved}`;
            if (!count) await shortage(tx, u, variant, godownId, line.name);
          }
        }
      }
      lines.push({
        variant: { connect: { id: line.variantId } },
        quantity: line.quantity,
        rate: line.rate,
        reserved,
        dispatched: immediate ? line.quantity : 0,
        delivered: immediate ? line.quantity : 0,
        untracked: line.untracked,
        tracking: line.untracked ? "UNTRACKED_STOCK" : "TRACKED",
      });
    }
    const issuedAt = new Date();
    const number = await nextNumber(tx, kind, config, issuedAt);
    const snapshot: Snapshot = {
      ...summary,
      advanceUsed: money(advanceUsed),
      employee: u.name,
      source: source?.number ?? "",
      form,
    };
    const doc = await tx.salesDocument.create({
      data: {
        number,
        issuedAt,
        kind,
        godownId,
        createdById: u.id,
        customerId: customerId ?? null,
        sourceId: source?.id ?? null,
        validUntil: kind === "QUOTE" ? form.validUntil : null,
        status: kind === "QUOTE" ? "SENT" : kind === "ORDER" ? "PENDING" : "ISSUED",
        delivery: immediate ? "DELIVERED" : kind === "BILL" ? "READY" : "PENDING",
        total: totals.total,
        balance: kind === "BILL" ? totals.total : 0,
        snapshot: json(snapshot),
        lines: { create: lines },
      },
    });
    if (source) {
      const status = kind === "QUOTE" ? "REVISED" : "CONVERTED";
      await tx.salesDocument.update({ where: { id: source.id }, data: { status } });
      await record(tx, u, source, status, { number });
    }
    await record(
      tx,
      u,
      doc,
      "ISSUE",
      {
        dueDate: form.dueDate,
        discount: totals.discount,
        reason: form.reason,
        manualReason: form.manualReason,
        override: totals.lines
          .filter((l) => l.override)
          .map((l) => ({ variantId: l.id, price: l.price, rate: l.rate, untracked: l.untracked })),
      },
      key,
    );
    if (immediate)
      for (const line of totals.lines)
        if (line.quantity > line.untracked)
          await movement(tx, u, doc, line.variantId!, line.quantity - line.untracked);
    let current = doc;
    for (const p of form.payments) current = await collect(tx, u, current, p);
    await applyAdvances(tx, u, [current], advances);
    await tx.salesDraft.deleteMany({ where: { userId: u.id, id: key.requestKey } });
    return doc.id;
  });
}
async function collect(tx: Tx, u: Actor, doc: SalesDocument, p: z.infer<typeof payment>, key?: Key) {
  ensure(
    doc.kind === "BILL" && doc.status === "ISSUED" && doc.balance.gte(p.amount),
    "Payment exceeds the outstanding balance or bill closed",
    409,
  );
  const saved = await tx.salesDocument.update({
    where: { id: doc.id },
    data: { paid: { increment: p.amount }, balance: { decrement: p.amount } },
  });
  await record(
    tx,
    u,
    saved,
    "PAYMENT",
    { confirmed: p.confirmed, paymentDate: p.paymentDate || today(), notes: p.notes },
    key,
    p,
  );
  return saved;
}
const reason = z.string().trim().min(1, "Enter a reason").max(400);
const pieces = z.number().int().min(0).max(1000000);
export const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("PAYMENT"), payment }),
  z.object({ action: z.enum(["ACCEPT", "REJECT"]) }),
  z.object({ action: z.enum(["CANCEL", "REQUEST_CANCEL"]), reason }),
  z.object({
    action: z.enum(["CREDIT", "REFUND"]),
    amount,
    reason,
    method: method.optional(),
    reference: z.string().trim().max(80).default(""),
  }),
  z.object({ action: z.literal("RETURN"), lineId: id, usable: pieces, damaged: pieces, reason }),
  z.object({
    action: z.literal("RECONCILE"),
    lineId: id,
    reason,
    physical: pieces.optional(),
    stockVersion: z.string().max(120).optional(),
  }),
  z.object({
    action: z.enum(["DISPATCH", "DELIVER"]),
    lines: z
      .array(z.object({ lineId: id, quantity: id }))
      .min(1)
      .max(150),
  }),
]);
type Action = z.infer<typeof actionSchema>;
export function act(u: Actor, docId: number, a: Action, key: Key) {
  return once(u, key, async (tx) => {
    const target = await tx.salesDocument.findUnique({
      where: { id: docId },
      select: { customerId: true, kind: true },
    });
    ensure(target && ["BILL", "QUOTE", "ORDER"].includes(target.kind), "Document not found", 404);
    if (target.customerId) await lockCustomer(tx, u, target.customerId);
    const d = await getLocked(tx, u, docId);
    const { action } = a;
    if (action === "PAYMENT") {
      await collect(tx, u, d, a.payment, key);
      return d.id;
    }
    let data: Prisma.SalesDocumentUpdateInput = {};
    let entry: Entry | undefined;
    let extra: Record<string, unknown> = {};
    switch (a.action) {
      case "ACCEPT":
      case "REJECT":
        ensure(
          d.kind === "QUOTE" && d.status === "SENT" && d.validUntil! >= today(),
          "Quotation unavailable or expired",
          409,
        );
        data.status = action === "ACCEPT" ? "ACCEPTED" : "REJECTED";
        break;
      case "CANCEL":
      case "REQUEST_CANCEL": {
        ensure(["PENDING", "ISSUED"].includes(d.status), "This document cannot be cancelled", 409);
        if (action === "REQUEST_CANCEL") {
          ensure(
            !(await tx.salesEvent.findFirst({ where: { documentId: d.id, action } })),
            "Already awaiting cancellation",
            409,
          );
          break;
        }
        adminOnly(u);
        await release(tx, d);
        data = { status: "CANCELLED", delivery: "CANCELLED", balance: 0 };
        extra = { balanceRemoved: money(d.balance), reversed: money(d.total.minus(d.credit)) };
        break;
      }
      case "CREDIT":
      case "REFUND": {
        adminOnly(u);
        ensure(d.kind === "BILL" && new D(a.amount).gt(0), "Enter a positive amount on a bill");
        if (action === "CREDIT") {
          ensure(
            d.status === "ISSUED" && d.total.minus(d.credit).gte(a.amount),
            "Credit exceeds the bill value",
          );
          data = { credit: { increment: a.amount }, balance: D.max(0, d.balance.minus(a.amount)) };
        } else {
          const refundable = d.paid
            .minus(d.refunded)
            .minus(d.status === "CANCELLED" ? 0 : d.total.minus(d.credit));
          ensure(
            a.method && refundable.gte(a.amount),
            "Cancel the bill or record a credit before refunding an overpayment",
          );
          data = { refunded: { increment: a.amount } };
        }
        entry = { amount: a.amount, method: a.method ?? "Credit note", reference: a.reference };
        break;
      }
      case "RECONCILE": {
        adminOnly(u);
        const line = d.lines.find((l) => l.id === a.lineId);
        ensure(line?.untracked && !line.reconciledAt, "No untracked quantity to reconcile", 409);
        const variantId = line.variantId!,
          godownId = d.godownId;
        await lockLevels(tx, godownId, [variantId]);
        const level = await tx.stockLevel.findUnique({
          where: { variantId_godownId: { variantId, godownId } },
        });
        if (a.physical === undefined) {
          ensure(
            level?.countedAt && level.countedAt >= d.issuedAt,
            "Record a physical count first. Do not deduct earlier sales again.",
          );
        } else {
          const [current] = await products(tx, godownId, [variantId]);
          ensure(current && current.version === a.stockVersion, "Stock changed. Check the count again.", 409);
          ensure(a.physical >= current.held, "The current count must cover reservations.");
          const delta = a.physical - current.physicalQty;
          if (!level) {
            const inserted = await tx.stockLevel.createMany({
              data: [{ variantId, godownId, quantity: a.physical, countedAt: new Date() }],
              skipDuplicates: true,
            });
            ensure(inserted.count === 1, "Stock changed. Check again.", 409);
          } else
            await tx.stockLevel.update({
              where: { variantId_godownId: { variantId, godownId } },
              data: { quantity: { increment: delta }, countedAt: new Date() },
            });
          if (delta)
            await tx.stockMovement.create({
              data: {
                variantId,
                godownId,
                quantityChange: delta,
                reason: "ADJUSTMENT",
                note: a.reason,
                referenceType: "SALE_RECONCILIATION",
                referenceId: String(d.id),
                createdById: u.id,
              },
            });
          extra = { before: current.physicalQty, after: a.physical };
        }
        await tx.salesLine.update({ where: { id: line.id }, data: { reconciledAt: new Date() } });
        break;
      }
      case "RETURN": {
        ensure(u.permissions.includes("returns.record"), "No return access", 403);
        const line = d.lines.find((l) => l.id === a.lineId);
        ensure(line?.variantId && d.kind === "BILL", "Use a financial credit for an untracked return");
        const prior = await tx.stockRequest.findMany({
          where: { salesLineId: line.id, status: { not: "REJECTED" } },
          select: { quantity: true, damagedQuantity: true },
        });
        const remaining =
          Math.min(line.dispatched, line.quantity - line.untracked) -
          prior.reduce((sum, r) => sum + r.quantity + r.damagedQuantity, 0);
        ensure(
          a.usable + a.damaged <= remaining,
          "Only " + remaining + " tracked pieces can still be returned",
          409,
        );
        const request = await submitCustomerReturn(
          {
            salesLineId: line.id,
            variantId: line.variantId,
            godownId: d.godownId,
            userId: u.id,
            usableQuantity: a.usable,
            damagedQuantity: a.damaged,
            reasonText: a.reason,
            note: "Bill " + d.number,
          },
          tx,
        );
        extra = { stockRequestId: request.id };
        break;
      }
      case "DISPATCH":
      case "DELIVER": {
        ensure(d.kind === "BILL" && d.status === "ISSUED", "Cannot fulfil this document", 409);
        const selection = new Map(a.lines.map((l) => [l.lineId, l.quantity]));
        ensure(
          selection.size === a.lines.length && a.lines.every((l) => d.lines.some((i) => i.id === l.lineId)),
          "Check the delivery items",
        );
        for (const l of d.lines) {
          const qty = selection.get(l.id);
          if (!qty) continue;
          if (action === "DELIVER") {
            ensure(l.delivered + qty <= l.dispatched, "Confirm dispatch before delivery", 409);
            l.delivered += qty;
          } else {
            ensure(l.dispatched + qty <= l.quantity, "Already dispatched or too many pieces", 409);
            const tracked = Math.min(l.reserved, qty);
            if (tracked) {
              const changed = await tx.stockLevel.updateMany({
                where: {
                  variantId: l.variantId!,
                  godownId: d.godownId,
                  reserved: { gte: tracked },
                  quantity: { gte: tracked },
                },
                data: { reserved: { decrement: tracked }, quantity: { decrement: tracked } },
              });
              ensure(changed.count, "Reserved goods are unavailable", 409);
              await movement(tx, u, d, l.variantId!, tracked);
              l.reserved -= tracked;
            }
            l.dispatched += qty;
          }
          await tx.salesLine.update({
            where: { id: l.id },
            data: { reserved: l.reserved, dispatched: l.dispatched, delivered: l.delivered },
          });
        }
        data.delivery = d.lines.every((l) => l.delivered === l.quantity)
          ? "DELIVERED"
          : d.lines.some((l) => l.delivered)
            ? "PARTIALLY_DELIVERED"
            : d.lines.every((l) => l.dispatched === l.quantity)
              ? "DISPATCHED"
              : "PARTIALLY_DISPATCHED";
        break;
      }
    }
    const updated = await tx.salesDocument.update({ where: { id: d.id }, data });
    await record(tx, u, updated, action, { ...a, ...extra }, key, entry);
    return d.id;
  });
}

// All balance writers take this lock before document or stock locks.
export async function lockCustomer(tx: Tx, u: Actor, customerId: number) {
  await tx.$queryRaw`SELECT id FROM customers WHERE id=${customerId} FOR UPDATE`;
  const customer = await tx.customer.findUnique({ where: { id: customerId } });
  ensure(customer, "Customer not found", 404);
  await location(tx, u, customer.godownId);
  return customer;
}

export async function allocate(
  tx: Tx,
  u: Actor,
  bill: SalesDocument,
  receipt: SalesDocument,
  value: Prisma.Decimal,
) {
  const updated = await tx.salesDocument.update({
    where: { id: bill.id, balance: { gte: value }, status: "ISSUED" },
    data: { paid: { increment: value }, balance: { decrement: value } },
  });
  await record(tx, u, updated, "ALLOCATION", { receiptId: receipt.id, receipt: receipt.number }, undefined, {
    amount: money(value),
    reference: "",
    method: "Khata",
  });
  return updated;
}

// Called with the customer locked. An allocation moves credit, never cash.
export async function applyAdvances(tx: Tx, u: Actor, bills: SalesDocument[], advances: SalesDocument[]) {
  let index = 0;
  for (let bill of bills) {
    while (bill.balance.gt(0) && index < advances.length) {
      const receipt = advances[index]!;
      const used = D.min(bill.balance, receipt.credit);
      bill = await allocate(tx, u, bill, receipt, used);
      advances[index] = await tx.salesDocument.update({
        where: { id: receipt.id, credit: { gte: used } },
        data: { credit: { decrement: used } },
      });
      if (used.eq(receipt.credit)) index++;
    }
  }
}
