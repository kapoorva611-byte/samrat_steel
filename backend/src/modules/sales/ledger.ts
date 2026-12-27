import { z } from "zod";
import { D, amount, ensure, id, money, payment, today } from "./pricing.js";
import {
  adminOnly,
  allocate,
  applyAdvances,
  json,
  lockCustomer,
  nextNumber,
  once,
  record,
  settings,
  type Actor,
  type Key,
  type Tx,
} from "./service.js";

export const ledgerInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("PAYMENT"), payment, invoiceIds: z.array(id).max(500).default([]) }),
  z.object({
    action: z.literal("OPENING"),
    amount: amount.refine((v) => new D(v).gt(0)),
    notes: z.string().trim().max(400).default(""),
    dueDate: z.union([z.literal(""), z.iso.date()]).default(""),
  }),
  z.object({
    action: z.literal("REVERSE"),
    eventId: id,
    reason: z.string().trim().min(1, "Enter the reason for correction").max(400),
  }),
]);
type Input = z.infer<typeof ledgerInput>;

export function postEntry(user: Actor, customerId: number, input: Input, key: Key) {
  return once(user, key, async (tx) => {
    if (input.action !== "PAYMENT") adminOnly(user);
    const customer = await lockCustomer(tx, user, customerId);
    if (input.action === "REVERSE") return reverse(tx, user, customerId, input, key);
    const opening = input.action === "OPENING";
    const kind = opening ? "OPENING" : "RECEIPT";
    const value = opening ? input.amount : input.payment.amount;
    const config = await settings(tx);
    const issuedAt = new Date();
    const number = await nextNumber(tx, kind, config, issuedAt);
    const base = {
      customerId,
      number,
      kind,
      issuedAt,
      createdById: user.id,
      godownId: customer.godownId,
      total: value,
      delivery: "NONE",
      snapshot: json({ customer, employee: user.name, config }),
    };
    if (opening) {
      ensure(
        !(await tx.salesDocument.findFirst({ where: { customerId, kind, status: "ISSUED" } })),
        "Opening balance already recorded",
        409,
      );
      const doc = await tx.salesDocument.create({ data: { ...base, status: "ISSUED", balance: value } });
      await record(tx, user, doc, "OPENING", input, key);
      await reconcileCredit(tx, user, customerId);
      return doc.id;
    }

    const p = input.payment;
    const bills = await outstanding(tx, customerId);
    const selected = new Set(input.invoiceIds);
    ensure(
      bills.filter((b) => selected.has(b.id)).length === selected.size,
      "Selected dues changed. Check the balance again.",
      409,
    );
    bills.sort((a, b) => Number(selected.has(b.id)) - Number(selected.has(a.id)));
    const receipt = await tx.salesDocument.create({ data: { ...base, status: "POSTED", paid: value } });
    const allocations = [];
    let left = new D(value);
    for (const bill of bills) {
      if (left.isZero()) break;
      const used = D.min(left, bill.balance);
      await allocate(tx, user, bill, receipt, used);
      allocations.push({ id: bill.id, number: bill.number, amount: money(used) });
      left = left.minus(used);
    }
    if (left.gt(0)) await tx.salesDocument.update({ where: { id: receipt.id }, data: { credit: left } });
    await record(
      tx,
      user,
      receipt,
      "PAYMENT",
      {
        allocations,
        advance: money(left),
        notes: p.notes,
        confirmed: p.confirmed,
        paymentDate: p.paymentDate || today(),
      },
      key,
      p,
    );
    return receipt.id;
  });
}

function outstanding(tx: Tx, customerId: number) {
  return tx.salesDocument.findMany({
    where: { customerId, status: "ISSUED", kind: { in: ["BILL", "OPENING"] }, balance: { gt: 0 } },
    orderBy: [{ kind: "desc" }, { issuedAt: "asc" }, { id: "asc" }],
  });
}

// Reopened dues may be covered by a later payment that was previously an advance.
async function reconcileCredit(tx: Tx, user: Actor, customerId: number) {
  const advances = await tx.salesDocument.findMany({
    where: { customerId, kind: "RECEIPT", credit: { gt: 0 } },
    orderBy: { id: "asc" },
  });
  if (advances.length) await applyAdvances(tx, user, await outstanding(tx, customerId), advances);
}

// Reversals append compensating entries. Never change the original payment or its allocations.
async function reverse(
  tx: Tx,
  user: Actor,
  customerId: number,
  input: Extract<Input, { action: "REVERSE" }>,
  key: Key,
) {
  const event = await tx.salesEvent.findFirst({
    where: { id: input.eventId, document: { customerId }, action: { in: ["PAYMENT", "OPENING"] } },
    include: { document: true },
  });
  ensure(event, "Entry not found", 404);
  const doc = event.document;
  ensure(
    !(await tx.salesEvent.findFirst({
      where: {
        documentId: doc.id,
        action: { in: ["REVERSAL", "VOID_OPENING"] },
        details: { path: ["eventId"], equals: event.id },
      },
    })),
    "Already corrected",
    409,
  );
  if (event.action === "OPENING") {
    ensure(doc.paid.isZero(), "Reverse the allocated payments first", 409);
    const saved = await tx.salesDocument.update({
      where: { id: doc.id },
      data: { status: "VOID", balance: 0 },
    });
    await record(tx, user, saved, "VOID_OPENING", input, key);
    return doc.id;
  }
  const receipt = doc.kind === "RECEIPT";
  const allocations = receipt
    ? await tx.salesEvent.findMany({
        where: {
          document: { customerId },
          action: "ALLOCATION",
          details: { path: ["receiptId"], equals: doc.id },
        },
        include: { document: true },
        orderBy: { documentId: "asc" },
      })
    : [event];
  let saved = doc;
  const updated = new Map<number, typeof doc>();
  for (const item of allocations) {
    const bill = updated.get(item.documentId) ?? item.document;
    const paid = bill.paid.sub(item.amount!);
    ensure(paid.gte(bill.refunded), "A refund is linked to this payment. Review it before correcting.", 409);
    const balance = bill.status === "ISSUED" ? D.max(0, bill.total.sub(bill.credit).sub(paid)) : 0;
    const revised = await tx.salesDocument.update({ where: { id: bill.id }, data: { paid, balance } });
    updated.set(bill.id, revised);
    if (receipt)
      await record(tx, user, revised, "UNALLOCATE", {
        ...input,
        receiptId: doc.id,
        amount: money(item.amount!),
      });
    else saved = revised;
  }
  if (receipt)
    saved = await tx.salesDocument.update({
      where: { id: doc.id },
      data: { status: "REVERSED", credit: 0, paid: 0 },
    });
  await record(tx, user, saved, "REVERSAL", input, key, {
    amount: money(event.amount!),
    reference: "",
    method: event.method!,
  });
  await reconcileCredit(tx, user, customerId);
  return doc.id;
}
