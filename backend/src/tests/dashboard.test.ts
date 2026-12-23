import { loginWith } from "./login.js";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { app } from "../app.js";
import { prisma } from "../db.js";
import { resetDb } from "./helpers.js";

beforeEach(async () => {
  await resetDb();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("dashboard summary", () => {
  it("groups active stock by product category", async () => {
    const role = await prisma.role.create({
      data: { name: "Owner", permissions: ["dashboard.view", "stock.manage"] },
    });
    await prisma.user.create({
      data: {
        name: "Owner",
        email: "owner@example.com",
        passwordHash: await bcrypt.hash("owner-password-123", 4),
        roleId: role.id,
      },
    });

    const brand = await prisma.brand.create({ data: { name: "Samrat" } });
    const chairs = await prisma.category.create({ data: { name: "Chairs" } });
    const tables = await prisma.category.create({ data: { name: "Tables" } });
    const chairProduct = await prisma.product.create({
      data: { name: "Chair model", brandId: brand.id, categoryId: chairs.id },
    });
    const tableProduct = await prisma.product.create({
      data: { name: "Table model", brandId: brand.id, categoryId: tables.id },
    });
    const chairVariantA = await prisma.productVariant.create({
      data: { productId: chairProduct.id, sku: "CHAIR-A", listPrice: "100.00" },
    });
    const chairVariantB = await prisma.productVariant.create({
      data: { productId: chairProduct.id, sku: "CHAIR-B", listPrice: "120.00" },
    });
    const tableVariant = await prisma.productVariant.create({
      data: { productId: tableProduct.id, sku: "TABLE-A", listPrice: "200.00" },
    });
    const godown = await prisma.godown.create({ data: { name: "Main" } });
    await prisma.stockLevel.createMany({
      data: [
        { variantId: chairVariantA.id, godownId: godown.id, quantity: 200 },
        { variantId: chairVariantB.id, godownId: godown.id, quantity: 40 },
        { variantId: tableVariant.id, godownId: godown.id, quantity: 85 },
      ],
    });

    const agent = request.agent(app);
    await agent
      .post("/api/auth/login")
      .send({ email: "owner@example.com", password: "owner-password-123" })
      .expect(200);

    const response = await agent.get("/api/dashboard/summary").expect(200);
    expect(response.body.stockByCategory).toEqual([
      { categoryId: chairs.id, category: "Chairs", units: 240 },
      { categoryId: tables.id, category: "Tables", units: 85 },
    ]);
  });
});

describe("best sellers", () => {
  const path = "/api/dashboard/best-sellers";
  it("counts sold units across variants by IST month, brand and category within the user's locations", async () => {
    const admin = await loginWith(["stock.manage", "dashboard.view"]);
    const viewer = await loginWith(["dashboard.view"], "restricted@example.com");
    const user = await prisma.user.findUniqueOrThrow({ where: { email: "restricted@example.com" } });
    const home = await prisma.godown.create({ data: { name: "Home", assignments: { create: { userId: user.id } } } });
    const other = await prisma.godown.create({ data: { name: "Other" } });
    const brand = await prisma.brand.create({ data: { name: "Furniture" } });
    const chairs = await prisma.category.create({ data: { name: "Chairs" } });
    const model = await prisma.product.create({ data: {
      name: "Lotus", brandId: brand.id, categoryId: chairs.id,
      variants: { create: [{ sku: "BLUE" }, { sku: "RED" }] },
    }, include: { variants: true } });
    const table = await prisma.product.create({ data: {
      name: "Desk", brand: { create: { name: "Other" } }, category: { create: { name: "Tables" } },
      variants: { create: { sku: "WOOD" } },
    }, include: { variants: true } });
    const variantId = model.variants[0]!.id;
    const godownId = home.id;
    const today = new Date(Date.now() + 330 * 60000);
    const boundary = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1) - 330 * 60000;
    await prisma.stockMovement.createMany({ data: [
      { godownId, variantId, quantityChange: -5, reason: "SALE", createdAt: new Date(boundary - 1) },
      { godownId, variantId: model.variants[1]!.id, quantityChange: -4, reason: "SALE", createdAt: new Date(boundary) },
      { godownId: other.id, variantId: table.variants[0]!.id, quantityChange: -7, reason: "SALE" },
      { godownId, variantId, quantityChange: -50, reason: "DAMAGE" },
      { godownId, variantId, quantityChange: -60, reason: "TRANSFER_OUT" },
      { godownId, variantId, quantityChange: 10, reason: "RETURN" },
      { godownId, variantId, quantityChange: -99, reason: "SALE", createdAt: new Date(boundary - 120 * 86400000) },
    ] });
    const hidden = await viewer.get("/api/dashboard/summary").expect(200);
    expect(hidden.body.stockByGodown.map((g:{godownId:number})=>g.godownId)).toEqual([home.id]);
    const { body } = await admin.get(path + "?months=3").expect(200);
    expect(body.overall.units).toBe(16);
    expect(body.overall.brands).toMatchObject([{ name: "Furniture", units: 9 }, { name: "Other", units: 7 }]);
    expect(body.monthly[2].categories[0]).toMatchObject({ name: "Tables", units: 7 });
    expect(body.monthly[2].brands[0].name).toBe("Other");
    expect(body.overall.products[0].history[body.monthly[1].period]).toBe(5);
    expect(body.overall.products[0].history[body.monthly[2].period]).toBe(4);
    expect(body.overall.products.map((p: { name: string }) => p.name)).toEqual(["Lotus", "Desk"]);
    expect(body.monthly.map((m: { units: number }) => m.units)).toEqual([0, 5, 11]);
    expect((await admin.get(path + "?months=3&brandId=" + brand.id)).body.overall.units).toBe(9);
    expect((await admin.get(path + "?months=3&categoryId=" + table.categoryId)).body.overall.units).toBe(7);
    expect((await viewer.get(path + "?months=3")).body.overall.units).toBe(9);
    // A brand's sales include models outside the five displayed products.
    for (let i = 0; i < 6; i++) {
      await prisma.product.create({ data: {
        name: "Small " + i, brandId: table.brandId, categoryId: table.categoryId,
        variants: { create: { sku: "S" + i, stockMovements: { create: { godownId, reason: "SALE", quantityChange: -1 } } } },
      } });
    }
    const ranked = (await admin.get(path + "?months=3")).body.overall;
    expect(ranked.products).toHaveLength(5);
    expect(ranked.units).toBe(22);
    expect(ranked.brands[0]).toMatchObject({ name: "Other", units: 13 });
    await admin.get(path + "?months=-1").expect(400);
    await admin.get(path + "?brandId=abc").expect(400);
    await (await loginWith(["stock.view"], "staff@example.com")).get(path).expect(403);
  });
});
