import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { app } from "../../app.js";
import { prisma } from "../../db.js";
import { resetDb } from "../../tests/helpers.js";

let brandId: number;
let categoryId: number;

async function loginWith(permissions: string[]) {
  const role = await prisma.role.create({ data: { name: "Tester", permissions } });
  await prisma.user.create({
    data: {
      name: "Tester",
      email: "tester@example.com",
      passwordHash: await bcrypt.hash("password-123456", 4),
      roleId: role.id,
    },
  });
  const agent = request.agent(app);
  await agent
    .post("/api/auth/login")
    .send({ email: "tester@example.com", password: "password-123456" })
    .expect(200);
  return agent;
}

beforeEach(async () => {
  await resetDb();
  brandId = (await prisma.brand.create({ data: { name: "Nilkamal" } })).id;
  categoryId = (await prisma.category.create({ data: { name: "Chairs" } })).id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("Quick Add", () => {
  it("needs only a name, brand, category, and colours", async () => {
    const agent = await loginWith(["catalogue.manage"]);
    const response = await agent
      .post("/api/products")
      .send({
        name: "Plastic Chair",
        brandId,
        categoryId,
        variants: [{ colour: "Red" }, { colour: "Blue" }, { colour: "Green" }, { colour: "Brown" }],
      })
      .expect(201);

    expect(response.body.variants).toHaveLength(4);
    expect(response.body.variants.map((variant: { sku: string }) => variant.sku)).toEqual(
      [1, 2, 3, 4].map((number) => `SS-${response.body.id}-${number}`),
    );
    expect(response.body.variants[0].listPrice).toBeNull();
  });

  it("refuses the same product name under the same brand and category", async () => {
    const agent = await loginWith(["catalogue.manage"]);
    const body = { name: "Plastic Chair", brandId, categoryId, variants: [{}] };
    await agent.post("/api/products").send(body).expect(201);
    await agent.post("/api/products").send({ ...body, name: "plastic chair" }).expect(409);
  });

  it("refuses two variants with the same colour and size", async () => {
    const agent = await loginWith(["catalogue.manage"]);
    await agent
      .post("/api/products")
      .send({ name: "Stool", brandId, categoryId, variants: [{ colour: "Red" }, { colour: "red" }] })
      .expect(400);
    expect(await prisma.product.count()).toBe(0);
  });

  it("allows purchase prices only for people with the cost permission", async () => {
    const body = {
      name: "Chair 2001",
      brandId,
      categoryId,
      variants: [{ colour: "Green", purchasePrice: "620.00" }],
    };
    const staff = await loginWith(["catalogue.manage"]);
    await staff.post("/api/products").send(body).expect(403);
    expect(await prisma.product.count()).toBe(0);

    await resetDb();
    brandId = (await prisma.brand.create({ data: { name: "Nilkamal" } })).id;
    categoryId = (await prisma.category.create({ data: { name: "Chairs" } })).id;
    const owner = await loginWith(["catalogue.manage", "costs.view"]);
    await owner.post("/api/products").send({ ...body, brandId, categoryId }).expect(201);
    expect(await prisma.variantCost.count()).toBe(1);
  });

  it("adds more variants to an existing product and prevents duplicate options", async () => {
    const agent = await loginWith(["catalogue.manage"]);
    const created = await agent
      .post("/api/products")
      .send({ name: "Table", brandId, categoryId, variants: [{ colour: "Brown" }] })
      .expect(201);
    const more = await agent
      .post(`/api/products/${created.body.id}/variants`)
      .send({ variants: [{ colour: "White" }] })
      .expect(201);

    expect(more.body.variants).toHaveLength(2);
    expect(more.body.variants[1].sku).toBe(`SS-${created.body.id}-2`);
    await agent
      .post(`/api/products/${created.body.id}/variants`)
      .send({ variants: [{ colour: "Brown" }] })
      .expect(400);
  });
});
