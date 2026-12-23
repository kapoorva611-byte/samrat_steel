import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { app } from "../app.js";
import { prisma } from "../db.js";
import { resetDb } from "./helpers.js";
import { loginWith } from "./login.js";

beforeEach(async () => {
  await resetDb();
  const role = await prisma.role.create({
    data: { name: "Billing Staff", permissions: ["catalogue.view", "stock.view"] },
  });
  await prisma.user.create({
    data: {
      name: "Staff",
      email: "staff@example.com",
      passwordHash: await bcrypt.hash("staff-password-123", 4),
      roleId: role.id,
    },
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("access control", () => {
  it("blocks anonymous requests", async () => {
    await request(app).get("/api/stock/levels").expect(401);
  });

  it("limits read-only staff to assigned locations across stock endpoints", async () => {
    const user = await prisma.user.findUniqueOrThrow({ where: { email: "staff@example.com" } });
    const brand = await prisma.brand.create({ data: { name: "Assigned Brand" } });
    const category = await prisma.category.create({ data: { name: "Assigned Category" } });
    const product = await prisma.product.create({ data: { name: "Assigned Chair", brandId: brand.id, categoryId: category.id, variants: { create: { sku: "ASSIGNED-CHAIR" } } }, include: { variants: true } });
    const assigned = await prisma.godown.create({ data: { name: "Staff Showroom", type: "SHOWROOM" } });
    const restricted = await prisma.godown.create({ data: { name: "Private Godown" } });
    await prisma.stockLevel.createMany({ data: [
      { variantId: product.variants[0]!.id, godownId: assigned.id, quantity: 7 },
      { variantId: product.variants[0]!.id, godownId: restricted.id, quantity: 21 },
    ] });
    await prisma.godownAssignment.create({ data: { userId: user.id, godownId: assigned.id } });
    const agent = request.agent(app);
    await agent.post("/api/auth/login").send({ email: "staff@example.com", password: "staff-password-123" }).expect(200);
    expect((await agent.get("/api/godowns").expect(200)).body.map((location: { id: number }) => location.id)).toEqual([assigned.id]);
    expect((await agent.get("/api/stock/levels").expect(200)).body.map((level: { godownId: number }) => level.godownId)).toEqual([assigned.id]);
    const availability = await agent.get(`/api/stock/availability/${product.variants[0]!.id}`).expect(200);
    expect(availability.body).toMatchObject({ total: 7, godowns: [{ godownId: assigned.id, quantity: 7 }] });
    await agent.get(`/api/stock/summary?godownId=${restricted.id}`).expect(403);
  });

  it("lets view-only staff see stock but blocks every stock change", async () => {
    const agent = request.agent(app);

    await agent
      .post("/api/auth/login")
      .send({ email: "staff@example.com", password: "staff-password-123" })
      .expect(200);

    await agent.get("/api/stock/levels").expect(200);
    await agent
      .post("/api/stock/receipts")
      .send({ variantId: 1, godownId: 1, quantity: 1 })
      .expect(403);
    await agent
      .post("/api/stock/transfers")
      .send({ variantId: 1, fromGodownId: 1, toGodownId: 2, quantity: 1 })
      .expect(403);
    await agent
      .post("/api/stock/adjustments")
      .send({ variantId: 1, godownId: 1, quantityChange: 1, reason: "ADJUSTMENT", note: "Correction" })
      .expect(403);
    await agent.get("/api/stock/requests").expect(403);
    await agent.get("/api/users").expect(403);
    await agent.post("/api/products").send({}).expect(403);
    await agent.post("/api/stock/returns").send({}).expect(403);
  });

  it("allows assigned staff to submit a return but prevents cross-location access and stock approval", async () => {
    const returnRole = await prisma.role.create({ data: { name: "Returns Staff", permissions: ["catalogue.view", "stock.view", "returns.record"] } });
    const user = await prisma.user.update({ where: { email: "staff@example.com" }, data: { roleId: returnRole.id } });
    const brand = await prisma.brand.create({ data: { name: "Nilkamal" } });
    const category = await prisma.category.create({ data: { name: "Chairs" } });
    const product = await prisma.product.create({ data: { name: "Chair", brandId: brand.id, categoryId: category.id, variants: { create: { sku: "RETURN-CHAIR" } } }, include: { variants: true } });
    const assigned = await prisma.godown.create({ data: { name: "Assigned showroom", type: "SHOWROOM" } });
    const other = await prisma.godown.create({ data: { name: "Other godown" } });
    await prisma.godownAssignment.create({ data: { userId: user.id, godownId: assigned.id } });
    const agent = request.agent(app);
    await agent.post("/api/auth/login").send({ email: "staff@example.com", password: "staff-password-123" }).expect(200);
    const returned = await agent.post("/api/stock/returns").send({ variantId: product.variants[0]!.id, godownId: assigned.id, usableQuantity: 2, damagedQuantity: 1, reasonText: "Customer changed mind" }).expect(201);
    expect(returned.body).toMatchObject({ source: "CUSTOMER_RETURN", status: "PENDING", quantity: 2, damagedQuantity: 1, requestedById: user.id, godownId: assigned.id });
    await agent.post("/api/stock/returns").send({ variantId: product.variants[0]!.id, godownId: other.id, usableQuantity: 1, damagedQuantity: 0, reasonText: "Wrong location" }).expect(403);
    await agent.post(`/api/stock/requests/${returned.body.id}/decision`).send({ decision: "APPROVE", approvedQuantity: 2 }).expect(403);
    await agent.post("/api/products").send({}).expect(403);
    expect(await prisma.stockLevel.count({ where: { variantId: product.variants[0]!.id } })).toBe(0);
  });

  it("lets a Godown Manager transfer stock, but not receive or adjust it", async () => {
    const managerRole = await prisma.role.create({
      data: { name: "Godown Manager", permissions: ["catalogue.view", "stock.view", "stock.request", "stock.transfer"] },
    });
    const brand = await prisma.brand.create({ data: { name: "Nilkamal" } });
    const category = await prisma.category.create({ data: { name: "Chairs" } });
    const product = await prisma.product.create({
      data: {
        name: "Chair 2001",
        brandId: brand.id,
        categoryId: category.id,
        variants: { create: { sku: "TEST-CHAIR" } },
      },
      include: { variants: true },
    });
    const source = await prisma.godown.create({ data: { name: "Main" } });
    const destination = await prisma.godown.create({ data: { name: "Showroom" } });
    const variant = product.variants[0]!;
    await prisma.stockLevel.create({ data: { variantId: variant.id, godownId: source.id, quantity: 5 } });
    const user = await prisma.user.update({
      where: { email: "staff@example.com" },
      data: { roleId: managerRole.id },
    });
    await prisma.godownAssignment.create({ data: { userId: user.id, godownId: source.id } });

    const agent = request.agent(app);
    await agent
      .post("/api/auth/login")
      .send({ email: "staff@example.com", password: "staff-password-123" })
      .expect(200);
    const transfer = await agent
      .post("/api/stock/transfers")
      .send({ variantId: variant.id, fromGodownId: source.id, toGodownId: destination.id, quantity: 2 })
      .expect(201);
    await agent.post(`/api/stock/transfers/${transfer.body.id}/dispatch`).send({ quantity: 2 }).expect(200);
    await agent.post(`/api/stock/transfers/${transfer.body.id}/receipts`).send({ quantity: 2 }).expect(403);
    const supplier = await prisma.supplier.create({ data: { name: "Test Supplier" } });
    const invoice = await prisma.purchaseInvoice.create({
      data: { supplierId: supplier.id, invoiceNumber: "INV-SECURITY", invoiceNumberNormalized: "inv-security", destinationGodownId: source.id, recordedById: user.id, lines: { create: { variantId: variant.id, invoiceQuantity: 10 } } },
      include: { lines: true },
    });
    await agent.post("/api/purchases/invoices").send({ supplierId: supplier.id, invoiceNumber: "INV-NO", lines: [{ variantId: variant.id, invoiceQuantity: 1 }] }).expect(403);
    const receipt = await agent.post(`/api/purchases/invoices/${invoice.id}/receipts`).send({
      godownId: source.id,
      lines: [{ invoiceLineId: invoice.lines[0]!.id, usableQty: 3, damagedQty: 0, rejectedQty: 0 }],
    }).expect(201);
    expect(receipt.body.status).toBe("PENDING");
    await agent.post(`/api/purchases/invoices/${invoice.id}/receipts`).send({
      godownId: destination.id,
      lines: [{ invoiceLineId: invoice.lines[0]!.id, usableQty: 1, damagedQty: 0, rejectedQty: 0 }],
    }).expect(403);
    expect((await prisma.stockLevel.findUniqueOrThrow({ where: { variantId_godownId: { variantId: variant.id, godownId: source.id } } })).quantity).toBe(3);
    const stockRequest = await agent
      .post("/api/stock/requests/additions")
      .send({ variantId: variant.id, godownId: source.id, quantity: 4, reasonText: "Counted extra", note: "Four boxes found" })
      .expect(201);
    expect((await prisma.stockLevel.findUniqueOrThrow({ where: { variantId_godownId: { variantId: variant.id, godownId: source.id } } })).quantity).toBe(3);
    await agent.get("/api/stock/requests").expect(200);
    await agent
      .post("/api/stock/receipts")
      .send({ variantId: variant.id, godownId: source.id, quantity: 1 })
      .expect(403);
    await agent
      .post("/api/stock/adjustments")
      .send({ variantId: variant.id, godownId: source.id, quantityChange: 1, reason: "ADJUSTMENT", note: "Correction" })
      .expect(403);

    const receiver = await prisma.user.create({
      data: { name: "Receiver", email: "receiver@example.com", passwordHash: await bcrypt.hash("receiver-password-123", 4), roleId: managerRole.id },
    });
    await prisma.godownAssignment.create({ data: { userId: receiver.id, godownId: destination.id } });
    const receiverAgent = request.agent(app);
    await receiverAgent.post("/api/auth/login").send({ email: "receiver@example.com", password: "receiver-password-123" }).expect(200);
    await receiverAgent.post(`/api/stock/transfers/${transfer.body.id}/receipts`).send({ quantity: 2 }).expect(200);

    const adminRole = await prisma.role.create({ data: { name: "Admin", permissions: ["stock.manage", "stock.view", "stock.transfer", "stock.request"] } });
    const admin = await prisma.user.create({
      data: { name: "Admin", email: "admin@example.com", passwordHash: await bcrypt.hash("admin-password-123", 4), roleId: adminRole.id },
    });
    const adminAgent = request.agent(app);
    await adminAgent.post("/api/auth/login").send({ email: "admin@example.com", password: "admin-password-123" }).expect(200);
    const queue = await adminAgent.get("/api/stock/requests").expect(200);
    expect(queue.body).toHaveLength(1);
    const decision = await adminAgent.post(`/api/stock/requests/${stockRequest.body.id}/decision`).send({ decision: "APPROVE", approvedQuantity: 2 }).expect(200);
    expect(decision.body).toMatchObject({ status: "APPROVED", approvedQuantity: 2, stockBefore: 3, stockAfter: 5, decidedById: admin.id });

    const movements = await prisma.stockMovement.findMany();
    expect(movements).toHaveLength(3);
    expect(movements.filter((movement) => movement.referenceType === "TRANSFER")).toHaveLength(2);
    expect(movements.find((movement) => movement.referenceType === "TRANSFER" && movement.quantityChange < 0)?.createdById).toBe(user.id);
    expect(movements.find((movement) => movement.referenceType === "TRANSFER" && movement.quantityChange > 0)?.createdById).toBe(receiver.id);
    expect(movements.find((movement) => movement.referenceType === "STOCK_REQUEST")?.createdById).toBe(admin.id);
  });

  it("allows an account with stock.manage to receive stock and records who did it", async () => {
    const adminRole = await prisma.role.create({
      data: { name: "Admin", permissions: ["catalogue.view", "stock.view", "stock.manage", "stock.transfer"] },
    });
    const brand = await prisma.brand.create({ data: { name: "Nilkamal" } });
    const category = await prisma.category.create({ data: { name: "Chairs" } });
    const product = await prisma.product.create({
      data: {
        name: "Chair 2001",
        brandId: brand.id,
        categoryId: category.id,
        variants: { create: { sku: "TEST-CHAIR" } },
      },
      include: { variants: true },
    });
    const godown = await prisma.godown.create({ data: { name: "Main" } });
    const variant = product.variants[0]!;
    const user = await prisma.user.update({
      where: { email: "staff@example.com" },
      data: { roleId: adminRole.id },
    });

    const agent = request.agent(app);
    await agent
      .post("/api/auth/login")
      .send({ email: "staff@example.com", password: "staff-password-123" })
      .expect(200);
    await agent
      .post("/api/stock/receipts")
      .send({ variantId: variant.id, godownId: godown.id, quantity: 2 })
      .expect(201);

    const movement = await prisma.stockMovement.findFirstOrThrow();
    expect(movement.createdById).toBe(user.id);
  });

  it("requires ten characters for temporary passwords and six for personal passwords", async () => {
    const admin = await loginWith(["users.manage"], "owner@example.test");
    const role = await prisma.role.findUniqueOrThrow({ where: { name: "Billing Staff" } });
    const account = { name: "New staff", email: "new@example.test", roleId: role.id };
    await admin.post("/api/users").send({ ...account, password: "abc123456" }).expect(400);
    const created = await admin.post("/api/users").send({ ...account, password: "abc1234567" }).expect(201);
    const reset = `/api/users/${created.body.id}/reset-password`;
    await admin.post(reset).send({ password: "def123456" }).expect(400);
    await admin.post(reset).send({ password: "def1234567" }).expect(200);
    const staff = request.agent(app);
    await staff.post("/api/auth/login").send({ email: account.email, password: "def1234567" }).expect(200);
    await staff.post("/api/auth/change-password").send({ currentPassword: "def1234567", newPassword: "ghi78" }).expect(400);
    await staff.get("/api/stock/levels").expect(403);
    await staff.post("/api/auth/change-password").send({ currentPassword: "def1234567", newPassword: "ghi789" }).expect(200);
    await staff.get("/api/stock/levels").expect(200);
    await request(app).post("/api/auth/login").send({ email: account.email, password: "ghi789" }).expect(200);
    await staff.post("/api/auth/change-password").send({ currentPassword: "ghi789", newPassword: "abc456" }).expect(200);
  });

  it("blocks everything except a password change while one is pending", async () => {
    await prisma.user.update({
      where: { email: "staff@example.com" },
      data: { mustChangePassword: true },
    });

    const agent = request.agent(app);
    await agent
      .post("/api/auth/login")
      .send({ email: "staff@example.com", password: "staff-password-123" })
      .expect(200);

    await agent.get("/api/stock/levels").expect(403);

    const me = await agent.get("/api/auth/me").expect(200);
    expect(me.body.mustChangePassword).toBe(true);

    await agent
      .post("/api/auth/change-password")
      .send({
        currentPassword: "staff-password-123",
        newPassword: "a-brand-new-password",
      })
      .expect(200);

    await agent.get("/api/stock/levels").expect(200);
  });
});
