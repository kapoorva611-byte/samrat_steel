import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { app } from "../../app.js";
import { prisma } from "../../db.js";
import { resetDb } from "../../tests/helpers.js";

let brandId: number;
let categoryId: number;

async function loginWith(permissions: string[], name="Tester") {
  const role = await prisma.role.create({ data: { name, permissions } });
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
    const owner = await loginWith(["catalogue.manage", "costs.view"], "Admin");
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

it("reserves manual codes first and skips collisions across concurrent additions", async () => {
  const agent = await loginWith(["catalogue.manage"]);
  const created = await agent.post("/api/products").send({
    name:"Bench", brandId, categoryId, variants:[{colour:"Red", sku:"  "}],
  }).expect(201);
  const id = created.body.id;
  const prefix = "SS-"+id+"-";
  expect(created.body.variants[0].sku).toBe(prefix+"1");
  await agent.post("/api/products").send({
    name:"Stool",brandId,categoryId,variants:[{sku:prefix+"2"}],
  }).expect(201);
  const url = "/api/products/"+id+"/variants";
  const batch = await agent.post(url).send({variants:[
    {colour:"Blue",sku:null}, {colour:"White",sku:"ss-"+id+"-3"},
  ]}).expect(201);
  expect(batch.body.variants.map((v:{sku:string})=>v.sku)).toEqual([prefix+"1",prefix+"4",prefix+"3"]);
  await Promise.all(["Yellow","Green"].map(colour=>agent.post(url).send({variants:[{colour}]}).expect(201)));
  const codes=await prisma.productVariant.findMany({where:{productId:id},orderBy:{id:"asc"},select:{sku:true}});
  expect(codes.map(v=>v.sku)).toEqual([1,4,3,5,6].map(n=>prefix+n));
  await agent.post(url).send({variants:[{colour:"Grey",sku:prefix+"1"}]}).expect(409);
  expect(await prisma.stockMovement.count()).toBe(0);
});
