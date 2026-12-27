import { logActivity } from "../../activity.js";
import { assertProductIsNew } from "../catalogue/products.routes.js";
import { skuGenerator } from "../catalogue/sku.js";
import { Router, type ErrorRequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../../db.js";
import { Prisma } from "../../generated/prisma/client.js";
import { requirePermission } from "../../middleware/auth.js";
import {
  actionSchema,
  act,
  adminOnly,
  addCustomer,
  issue,
  isAdmin,
  json,
  keyFor,
  location,
  lockKey,
  preview,
  products,
  scope,
  settings,
  type Actor,
} from "./service.js";
import {
  amount,
  customerSchema,
  D,
  ensure,
  formSchema,
  id,
  money,
  settingsSchema,
  today,
  type Snapshot,
} from "./pricing.js";
import { ledgerInput, postEntry } from "./ledger.js";
import { printDocument, printStatement, printPayment } from "./pdf.js";

export const salesRouter = Router();
const router = salesRouter;
router.use(requirePermission("sales.use"), (req, _res, next) => {
  ensure(
    ["Admin", "Staff", "Billing Staff", "Godown Manager"].includes(req.user!.role),
    "No sales access",
    403,
  );
  next();
});
const readId = z.coerce.number().int().positive().max(2147483647);
const start = (day: string) => new Date(day + "T00:00:00+05:30");
const end = (day: string) => new Date(+start(day) + 86400000);
const employee = { select: { id: true, name: true } };
const show = {
  id: true,
  number: true,
  kind: true,
  status: true,
  issuedAt: true,
  delivery: true,
  validUntil: true,
  total: true,
  paid: true,
  balance: true,
  refunded: true,
  credit: true,
  customerId: true,
  godownId: true,
  creator: employee,
  godown: employee,
  customer: { select: { id: true, name: true, phone: true } },
  events: { where: { action: "REQUEST_CANCEL" }, take: 1, select: { id: true } },
} as const;
function state<T extends { status: string; validUntil: string | null }>(doc: T) {
  return doc.validUntil && doc.validUntil < today() && ["SENT", "ACCEPTED"].includes(doc.status)
    ? { ...doc, status: "EXPIRED" }
    : doc;
}
async function readDoc(u: Actor, docId: number) {
  const doc = await prisma.salesDocument.findFirst({
    where: { id: docId, kind: { in: ["BILL", "QUOTE", "ORDER"] }, ...(await scope(u)) },
    include: {
      creator: employee,
      godown: employee,
      successor: { select: { id: true, number: true } },
      lines: {
        orderBy: { id: "asc" },
        include: {
          returns: {
            select: { id: true, status: true, quantity: true, damagedQuantity: true, approvedQuantity: true },
          },
        },
      },
      events: {
        orderBy: { id: "asc" },
        select: {
          id: true,
          user: employee,
          action: true,
          amount: true,
          method: true,
          reference: true,
          balance: true,
          createdAt: true,
          details: true,
        },
      },
    },
  });
  ensure(doc, "Document not found", 404);
  return state({ ...doc, snapshot: doc.snapshot as unknown as Snapshot });
}
router.get("/settings", async (_req, res) => res.json(await settings(prisma)));
router.put("/settings", async (req, res) => {
  adminOnly(req.user!);
  const data = settingsSchema.parse(req.body);
  await prisma.$transaction(async (tx) => {
    await lockKey(tx, "sales-settings");
    const prior = await settings(tx);
    const fields = (Object.keys(data) as (keyof typeof data)[]).filter(
      (field) => data[field] !== prior[field],
    );
    if (!fields.length) return;
    const version = await tx.salesSettings.create({ data: { userId: req.user!.id, data: json(data) } });
    await logActivity(tx, req.user!, { action: "SALES_SETTINGS", targetId: version.id, details: { fields } });
  });
  res.json(data);
});
router.post("/items", requirePermission("catalogue.manage"), async (req, res) => {
  const u = req.user!;
  adminOnly(u);
  const label = z.string().trim().max(90).default("");
  const { name, model, brand, category, colour, godownId } = z
    .object({
      godownId: id,
      name: z.string().trim().min(1).max(120),
      model: label,
      brand: label,
      category: label,
      colour: label,
    })
    .parse(req.body);
  const item = await prisma.$transaction(async (tx) => {
    const place = await location(tx, u, godownId);
    await tx.$executeRaw`LOCK TABLE brands,categories,products,product_variants IN SHARE ROW EXCLUSIVE MODE`;
    const brandName = brand || "Unspecified",
      categoryName = category || "Uncategorised";
    const b =
      (await tx.brand.findFirst({ where: { name: { equals: brandName, mode: "insensitive" } } })) ??
      (await tx.brand.create({ data: { name: brandName } }));
    const c =
      (await tx.category.findFirst({ where: { name: { equals: categoryName, mode: "insensitive" } } })) ??
      (await tx.category.create({ data: { name: categoryName } }));
    await assertProductIsNew(b.id, c.id, name, model || undefined, undefined, tx);
    const existing = await tx.product.findFirst({
      where: {
        ...(brand && { brandId: b.id }),
        name: { equals: name, mode: "insensitive" },
        ...(!model
          ? {}
          : { OR: [{ modelCode: null }, { modelCode: { equals: model, mode: "insensitive" } }] }),
      },
    });
    ensure(!existing, "A model with this name already exists. Choose it in search.", 409);
    const product = await tx.product.create({
      data: { brandId: b.id, categoryId: c.id, name, modelCode: model || null },
    });
    const generate = await skuGenerator(tx, []);
    const v = await tx.productVariant.create({
      data: { productId: product.id, sku: generate(product.id, 1), colour: colour || null },
    });
    await logActivity(tx, u, {
      action: "PRODUCT_ADDED",
      targetId: product.id,
      details: { name: product.name, location: place.name },
    });
    return (await products(tx, godownId, [v.id]))[0];
  });
  res.status(201).json(item);
});
router.get("/items/:id", async (req, res) => {
  const godownId = readId.parse(req.query.godownId);
  await location(prisma, req.user!, godownId);
  const [p] = await products(prisma, godownId, [readId.parse(req.params.id)]);
  ensure(p, "Active product not found", 404);
  res.json(p);
});
router.get("/items", async (req, res) => {
  const { godownId, q, customerId } = z
    .object({ godownId: readId, q: z.string().trim().max(120).default(""), customerId: readId.optional() })
    .parse(req.query);
  await location(prisma, req.user!, godownId);
  const recent = !q
    ? await prisma.stockMovement.groupBy({
        where: { godownId, reason: "SALE" },
        by: ["variantId"],
        _max: { id: true },
        orderBy: { _max: { id: "desc" } },
        take: 12,
      })
    : [];
  const options = await products(
    prisma,
    godownId,
    recent.length ? recent.map((r) => r.variantId) : undefined,
    q,
  );
  const history = customerId
    ? await prisma.$queryRaw<{ variantId: number; rate: string }[]>`
 SELECT DISTINCT ON(l."variantId") l."variantId",l.rate::text FROM sales_lines l JOIN sales_documents d ON d.id=l."documentId"
 WHERE d."godownId"=${godownId} AND d."customerId"=${customerId} AND d.status='ISSUED' AND l."variantId"=ANY(${options.map((o) => o.id)}::int[])
 ORDER BY l."variantId",d."issuedAt" DESC,d.id DESC`
    : [];
  res.json(options.map((o) => ({ ...o, previous: history.find((h) => h.variantId === o.id)?.rate })));
});
router.get("/drafts", async (req, res) => {
  const where = { userId: req.user!.id, ...(await scope(req.user!)) };
  const rows = await prisma.salesDraft.findMany({
    where,
    orderBy: { updatedAt: "desc" },
    take: 60,
    include: { godown: employee },
  });
  res.json(rows.map((r) => ({ ...r, id: r.id.split(":")[1] })));
});
router.put("/drafts/:key", async (req, res) => {
  const draft = z
    .object({
      godownId: id,
      kind: z.enum(["BILL", "QUOTE", "ORDER"]),
      data: z.record(z.string(), z.unknown()),
    })
    .parse(req.body);
  const user = req.user!;
  const { requestKey } = keyFor(user, String(req.params.key), draft);
  await location(prisma, user, draft.godownId);
  await prisma.$transaction(async (tx) => {
    await lockKey(tx, requestKey);
    if (await tx.salesEvent.findUnique({ where: { requestKey } })) return;
    const fields = { ...draft, data: json(draft.data) };
    await tx.salesDraft.upsert({
      where: { id: requestKey },
      create: { ...fields, id: requestKey, userId: user.id },
      update: fields,
    });
  });
  res.sendStatus(204);
});
router.delete("/drafts/:key", async (req, res) => {
  const u = req.user!,
    { requestKey } = keyFor(u, String(req.params.key), {});
  await prisma.salesDraft.deleteMany({ where: { id: requestKey, userId: u.id, ...(await scope(u)) } });
  res.sendStatus(204);
});
router.post("/preview", async (req, res) => {
  const form = formSchema.parse(req.body);
  const { totals } = await preview(prisma, req.user!, form);
  res.json(totals);
});
router.post("/documents", async (req, res) => {
  const { form, expected } = z.object({ form: formSchema, expected: amount.optional() }).parse(req.body);
  const u = req.user!;
  const docId = await issue(u, form, keyFor(u, req.get("Idempotency-Key"), { form, expected }), expected);
  res.status(201).json(await readDoc(u, docId));
});
router.post("/documents/:id/actions", async (req, res) => {
  const u = req.user!,
    docId = readId.parse(req.params.id);
  const a = actionSchema.parse(req.body);
  await act(u, docId, a, keyFor(u, req.get("Idempotency-Key"), { docId, a }));
  res.json(await readDoc(u, docId));
});
router.get("/documents/:id", async (req, res) =>
  res.json(await readDoc(req.user!, readId.parse(req.params.id))),
);
router.get("/documents/:id/pdf", async (req, res) => {
  const doc = await readDoc(req.user!, readId.parse(req.params.id));
  const format = z.enum(["A4", "58", "80"]).default("A4").parse(req.query.format);
  res
    .type("application/pdf")
    .set("Content-Disposition", 'inline; filename="' + doc.number.replaceAll("/", "-") + '.pdf"')
    .send(await printDocument(doc, format));
});
const filter = z.object({
  godownId: readId.optional(),
  employee: readId.optional(),
  customerId: readId.optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  kind: z.enum(["BILL", "QUOTE", "ORDER"]).default("BILL"),
  q: z.string().trim().max(120).default(""),
  payment: z.enum(["paid", "part", "unpaid", "due"]).optional(),
  page: readId.default(1),
  cancellation: z.enum(["1"]).optional(),
});
router.get("/documents", async (req, res) => {
  const f = filter.parse(req.query),
    user = req.user!;
  if (f.godownId) await location(prisma, user, f.godownId);
  const like = { contains: f.q, mode: "insensitive" as const };
  const where: Prisma.SalesDocumentWhereInput = {
    ...(await scope(user)),
    kind: f.kind,
    ...(f.godownId && { godownId: f.godownId }),
    ...(f.customerId && { customerId: f.customerId }),
    ...(f.employee && { createdById: f.employee }),
    issuedAt: { ...(f.from && { gte: start(f.from) }), ...(f.to && { lt: end(f.to) }) },
    ...(f.q && {
      OR: [
        { number: like },
        { customer: { OR: [{ name: like }, { phone: like }, { business: like }] } },
        { creator: { name: like } },
        { snapshot: { path: ["form", "buyer", "name"], string_contains: f.q, mode: "insensitive" } },
        { snapshot: { path: ["form", "buyer", "phone"], string_contains: f.q } },
      ],
    }),
    ...(f.payment && {
      status: "ISSUED",
      balance: f.payment === "paid" ? 0 : { gt: 0 },
      ...(f.payment === "part" && { paid: { gt: 0 } }),
      ...(f.payment === "unpaid" && { paid: 0 }),
    }),
    ...(f.cancellation && {
      status: { in: ["ISSUED", "PENDING"] },
      events: { some: { action: "REQUEST_CANCEL" } },
    }),
  };
  const [rows, count] = await prisma.$transaction([
    prisma.salesDocument.findMany({
      where,
      orderBy: { id: "desc" },
      select: { ...show, snapshot: true },
      skip: (f.page - 1) * 30,
      take: 30,
    }),
    prisma.salesDocument.count({ where }),
  ]);
  res.json({
    count,
    rows: rows.map(({ snapshot, ...d }) =>
      state({ ...d, buyer: (snapshot as unknown as Snapshot).form.buyer.name }),
    ),
  });
});
router.post("/customers", async (req, res) => {
  const data = z.object({ buyer: customerSchema, godownId: id }).parse(req.body);
  res
    .status(201)
    .json(await prisma.$transaction((tx) => addCustomer(tx, req.user!, data.godownId, data.buyer)));
});
router.get("/customers", async (req, res) => {
  const u = req.user!;
  const { q, godownId, page } = filter.parse(req.query);
  if (godownId) await location(prisma, u, godownId);
  const like = { contains: q, mode: "insensitive" as const };
  const customers = await prisma.customer.findMany({
    where: {
      ...(await scope(u)),
      ...(godownId && { godownId }),
      ...(req.query.pending === "1" && { documents: { some: { balance: { gt: 0 } } } }),
      OR: [{ name: like }, { phone: like }, { business: like }],
    },
    include: { godown: employee },
    orderBy: { id: "desc" },
    take: 30,
    skip: (page - 1) * 30,
  });
  const sums = customers.length
    ? await prisma.$queryRaw<
        { id: number; balance: string; advance: string; dueDate: string | null; lastPayment: string | null }[]
      >`
 SELECT d."customerId" as id,sum(d.balance)::text as balance,
 coalesce(sum(d.credit) FILTER(WHERE d.kind='RECEIPT'),0)::text as advance,
 min(nullif(e.details->>'dueDate','')) FILTER(WHERE d.balance>0) as "dueDate",
 max(p.day) as "lastPayment"
 FROM sales_documents d
 LEFT JOIN sales_events e ON d.id=e."documentId" AND e.action IN ('ISSUE','OPENING')
 LEFT JOIN LATERAL (SELECT max(coalesce(nullif(x.details->>'paymentDate',''),to_char(x."createdAt"+interval '330 minutes','YYYY-MM-DD'))) AS day
 FROM sales_events x WHERE x."documentId"=d.id AND x.action='PAYMENT'
 AND NOT EXISTS (SELECT 1 FROM sales_events v WHERE v."documentId"=d.id AND v.action='REVERSAL' AND v.details->>'eventId'=x.id::text)) p ON true
 WHERE d."customerId"=ANY(${customers.map((c) => c.id)}::int[]) GROUP BY d."customerId"`
    : [];
  res.json(customers.map((c) => ({ ...c, balance: "0", advance: "0", ...sums.find((s) => s.id === c.id) })));
});
router.post("/customers/:id/entries", async (req, res) => {
  const u = req.user!,
    customerId = readId.parse(req.params.id),
    input = ledgerInput.parse(req.body);
  const key = keyFor(u, req.get("Idempotency-Key"), { customerId, input });
  const documentId = await postEntry(u, customerId, input, key);
  const event = await prisma.salesEvent.findUniqueOrThrow({
    where: { requestKey: key.requestKey },
    select: { id: true },
  });
  res.status(201).json({ documentId, eventId: event.id });
});
router.get("/customers/:id/payments/:eventId/pdf", async (req, res) => {
  const customerId = readId.parse(req.params.id),
    eventId = readId.parse(req.params.eventId);
  const event = await prisma.salesEvent.findFirst({
    where: { id: eventId, action: "PAYMENT", document: { customerId, ...(await scope(req.user!)) } },
    include: {
      user: employee,
      document: {
        include: {
          customer: true,
          godown: employee,
          events: {
            where: { action: "REVERSAL", details: { path: ["eventId"], equals: eventId } },
            take: 1,
            select: { id: true },
          },
        },
      },
    },
  });
  ensure(event && event.document.customer, "Payment not found", 404);
  const d = event.document;
  const detail = event.details as {
    notes?: string;
    paymentDate?: string;
    advance?: string;
    allocations?: { number: string; amount: string }[];
  };
  res
    .type("application/pdf")
    .set("Cache-Control", "private, no-store")
    .send(
      await printPayment({
        ...detail,
        number: d.number,
        id: event.id,
        voided: d.events.length > 0,
        customer: d.customer!.name,
        phone: d.customer!.phone,
        employee: event.user.name,
        location: d.godown.name,
        method: event.method!,
        amount: money(event.amount!),
        reference: event.reference,
        date: event.createdAt,
      }),
    );
});
router.get("/customers/:id/balance", async (req, res) => {
  const customerId = readId.parse(req.params.id);
  ensure(
    await prisma.customer.findFirst({
      where: { id: customerId, ...(await scope(req.user!)) },
      select: { id: true },
    }),
    "Customer not found",
    404,
  );
  const sums = await prisma.salesDocument.groupBy({
    by: ["kind"],
    where: { customerId },
    _sum: { balance: true, credit: true },
  });
  res.json({
    due: money(sums.reduce((n, d) => n.add(d._sum.balance ?? 0), new D(0))),
    advance: sums.find((d) => d.kind === "RECEIPT")?._sum.credit ?? "0",
  });
});
router.get(["/customers/:id", "/customers/:id/pdf"], async (req, res) => {
  const customer = await prisma.customer.findFirst({
    where: { id: readId.parse(req.params.id), ...(await scope(req.user!)) },
    include: { godown: employee },
  });
  ensure(customer, "Customer not found", 404);
  const documents = await prisma.salesDocument.findMany({
    where: { customerId: customer.id, godownId: customer.godownId },
    select: {
      ...show,
      events: {
        select: {
          id: true,
          createdAt: true,
          action: true,
          amount: true,
          method: true,
          reference: true,
          details: true,
          user: employee,
        },
        orderBy: { id: "asc" },
      },
    },
    orderBy: { id: "desc" },
  });
  let balance = new D(0);
  const events = documents.flatMap((d) =>
    !["BILL", "OPENING", "RECEIPT"].includes(d.kind)
      ? []
      : d.events
          .filter((e) =>
            [
              "ISSUE",
              "OPENING",
              "VOID_OPENING",
              "PAYMENT",
              "REVERSAL",
              "CREDIT",
              "REFUND",
              "CANCEL",
            ].includes(e.action),
          )
          .map((e) => ({ ...e, number: d.number, total: d.total })),
  );
  const reversedIds = new Set(
    events
      .filter((e) => ["VOID_OPENING", "REVERSAL"].includes(e.action))
      .map((e) => (e.details as { eventId: number }).eventId),
  );
  const entries = events
    .sort((a, b) => a.id - b.id)
    .map((e) => {
      const { reversed, notes, reason, paymentDate, allocations, advance } = e.details as {
        reversed?: string;
        notes?: string;
        reason?: string;
        paymentDate?: string;
        allocations?: unknown;
        advance?: string;
      };
      const billed = ["ISSUE", "OPENING"].includes(e.action)
        ? e.total
        : e.action === "VOID_OPENING"
          ? e.total.neg()
          : e.action === "CANCEL"
            ? new D(reversed!).neg()
            : e.action === "CREDIT"
              ? e.amount!.neg()
              : new D(0);
      const received =
        e.action === "PAYMENT"
          ? e.amount!
          : ["REFUND", "REVERSAL"].includes(e.action)
            ? e.amount!.neg()
            : new D(0);
      balance = balance.plus(billed).minus(received);
      return {
        id: e.id,
        reversed: reversedIds.has(e.id),
        reference: e.reference,
        notes: notes || reason,
        paymentDate,
        allocations,
        advance,
        date: e.createdAt,
        number: e.number,
        action: e.action,
        employee: (e.details as { actor?: { name: string } }).actor?.name ?? e.user.name,
        employeeId: e.user.id,
        method: e.method,
        billed: money(billed),
        received: money(received),
        balance: money(balance),
      };
    });
  const open = documents
    .filter((d) => d.balance.gt(0))
    .map((d) => ({
      id: d.id,
      number: d.number,
      balance: d.balance,
      dueDate: (d.events[0]?.details as { dueDate?: string })?.dueDate,
    }));
  const due = open.reduce((n, d) => n.add(d.balance), new D(0));
  const advance = documents.reduce((n, d) => (d.kind === "RECEIPT" ? n.add(d.credit) : n), new D(0));
  const statement = { customer, entries, due: money(due), advance: money(advance), balance: money(balance) };
  if (req.path.endsWith("/pdf"))
    res
      .type("application/pdf")
      .set("Cache-Control", "private, no-store")
      .send(await printStatement(statement));
  else
    res.json({
      ...statement,
      open,
      documents: documents.filter((d) => ["BILL", "QUOTE", "ORDER"].includes(d.kind)).map(state),
    });
});
// One read-only view of the existing financial and stock histories and non-document changes.
// The event timestamp is when the employee acted, independent of a backdated payment.
router.get("/activity", async (req, res) => {
  adminOnly(req.user!);
  const { day, employee, page } = z
    .object({
      day: z.iso.date().default(today()),
      employee: readId.optional(),
      page: readId.default(1),
    })
    .parse(req.query);
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT * FROM (
      SELECT 'sale-' || e.id AS id, e."createdAt", e."userId",
        coalesce(e.details->'actor'->>'name',u.name) AS name, e.details->'actor'->>'role' AS role,
        e.action, d.kind, d.id AS "targetId", d.number AS label, g.name AS location,
        d."customerId", CASE WHEN e.action IN ('ISSUE','OPENING','VOID_OPENING') THEN d.total ELSE e.amount END AS amount,
        jsonb_strip_nulls(jsonb_build_object('reason',coalesce(nullif(e.details->>'reason',''),e.details->>'manualReason'),
        'method',e.method,'discount',e.details->>'discount','linked',e.details->>'number')) AS details
      FROM sales_events e JOIN sales_documents d ON e."documentId"=d.id
      JOIN users u ON u.id=e."userId" JOIN godowns g ON g.id=d."godownId"
      UNION ALL
      SELECT 'change-' || a.id, a."createdAt", a."userId", a."actorName", a."actorRole", a.action,
        'CHANGE', a."targetId", a.details->>'name', a.details->>'location', null, null, a.details
      FROM activity_entries a
      UNION ALL
      SELECT 'stock-' || m.id, m."createdAt", m."createdById", u.name, null, m.reason::text,
        'STOCK', m."variantId", v.sku, g.name, null, null,
        jsonb_build_object('pieces',m."quantityChange")
      FROM stock_movements m JOIN users u ON u.id=m."createdById"
      JOIN product_variants v ON v.id=m."variantId" JOIN godowns g ON g.id=m."godownId"
    ) activity
    WHERE "createdAt">=${start(day)} AND "createdAt"<${end(day)}
    ${employee ? Prisma.sql`AND "userId"=${employee}` : Prisma.empty}
    ORDER BY "createdAt" DESC, id DESC LIMIT 31 OFFSET ${(page - 1) * 30}`;
  res.json({ rows: rows.slice(0, 30), more: rows.length > 30 });
});
router.get("/daily", async (req, res) => {
  adminOnly(req.user!);
  const day = z.iso.date().default(today()).parse(req.query.day);
  const from = start(day),
    to = end(day);
  const groups = await prisma.$queryRaw`
 SELECT u.id AS "employeeId",u.name AS employee,g.id AS "godownId",g.name AS location,
 count(*) FILTER(WHERE e.action='ISSUE')::int AS bills,
 sum(CASE WHEN e.action='ISSUE' THEN d.total WHEN e.action='CANCEL' THEN -(e.details->>'reversed')::numeric WHEN e.action='CREDIT' THEN -e.amount ELSE 0 END)::text AS sales,
 sum(CASE WHEN e.action='PAYMENT' THEN e.amount WHEN e.action='REVERSAL' THEN -e.amount ELSE 0 END)::text AS collected,
 coalesce(sum(e.amount) FILTER(WHERE e.action='REFUND'),0)::text AS refunds
 FROM sales_events e JOIN sales_documents d ON d.id=e."documentId"
 JOIN users u ON u.id=e."userId" JOIN godowns g ON g.id=d."godownId"
 WHERE ((e.action='PAYMENT' AND e.details->>'paymentDate'=${day}) OR
 ((e.action<>'PAYMENT' OR e.details->>'paymentDate' IS NULL) AND e."createdAt">=${from} AND e."createdAt"<${to}))
 AND d.kind IN ('BILL','RECEIPT') AND e.action IN ('ISSUE','PAYMENT','REVERSAL','REFUND','CREDIT','CANCEL')
 GROUP BY u.id,g.id ORDER BY g.name,u.name`;
  const [due, deliveries, quotations, staff] = await Promise.all([
    prisma.salesDocument.aggregate({ _sum: { balance: true } }),
    prisma.salesDocument.count({ where: { kind: "BILL", status: "ISSUED", delivery: { not: "DELIVERED" } } }),
    prisma.salesDocument.count({
      where: { kind: "QUOTE", status: { in: ["SENT", "ACCEPTED"] }, validUntil: { gte: today() } },
    }),
    prisma.user.findMany({
      select: employee.select,
      where: {
        OR: [
          { stockMovements: { some: {} } },
          { salesEvents: { some: {} } },
          { activityEntries: { some: {} } },
          { isActive: true },
        ],
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
  ]);
  res.json({ day, groups, outstanding: due._sum.balance ?? 0, deliveries, quotations, staff });
});
router.get("/untracked", async (req, res) => {
  adminOnly(req.user!);
  const page = readId.default(1).parse(req.query.page);
  const lines = await prisma.salesLine.findMany({
    where: { untracked: { gt: 0 }, reconciledAt: null },
    include: { document: { select: { ...show, snapshot: true } } },
    orderBy: { id: "asc" },
    skip: (page - 1) * 30,
    take: 30,
  });
  res.json(
    lines.map((l) => {
      const { snapshot, ...doc } = l.document;
      const snap = snapshot as unknown as Snapshot;
      return {
        id: l.id,
        variantId: l.variantId,
        untracked: l.untracked,
        document: doc,
        reason: snap.form.manualReason,
        name: snap.totals.lines[snap.totals.lines.findIndex((i) => i.id === l.variantId)]?.name,
      };
    }),
  );
});
const invalid: ErrorRequestHandler = (err, _req, res, next) => {
  if (err instanceof z.ZodError) {
    res.status(400).json({
      error: "Check the highlighted entries",
      details: err.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
    });
    return;
  }
  next(err);
};
router.use(invalid);
