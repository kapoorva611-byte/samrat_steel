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
      data: { name: "Dashboard Viewer", permissions: ["dashboard.view"] },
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
