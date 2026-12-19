import fs from "node:fs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import sharp from "sharp";
import bcrypt from "bcryptjs";
import { app } from "../../app.js";
import { prisma } from "../../db.js";
import { imagePath } from "../../storage/imageStorage.js";
import { resetDb } from "../../tests/helpers.js";

let productId: number;
let variantId: number;

const photo = () =>
  sharp({ create: { width: 640, height: 480, channels: 3, background: "#aa3333" } })
    .png()
    .toBuffer();

async function loginWith(permissions: string[], email = "tester@example.com") {
  const role = await prisma.role.create({ data: { name: `Role ${email}`, permissions } });
  await prisma.user.create({
    data: {
      name: "Tester",
      email,
      passwordHash: await bcrypt.hash("password-123456", 4),
      roleId: role.id,
    },
  });
  const agent = request.agent(app);
  await agent.post("/api/auth/login").send({ email, password: "password-123456" }).expect(200);
  return agent;
}

beforeEach(async () => {
  await resetDb();
  const brand = await prisma.brand.create({ data: { name: "Nilkamal" } });
  const category = await prisma.category.create({ data: { name: "Chairs" } });
  const product = await prisma.product.create({
    data: {
      name: "Chair 2001",
      brandId: brand.id,
      categoryId: category.id,
      variants: { create: [{ sku: "T-1", colour: "Red" }] },
    },
    include: { variants: true },
  });
  productId = product.id;
  const variant = product.variants[0];
  if (!variant) throw new Error("Test variant was not created");
  variantId = variant.id;
});

afterAll(async () => {
  fs.rmSync(process.env.UPLOAD_DIR!, { recursive: true, force: true });
  await prisma.$disconnect();
});

describe("product photos", () => {
  it("saves two WebP sizes, makes the first photo primary, and hides its file key", async () => {
    const agent = await loginWith(["catalogue.manage", "catalogue.view"]);
    const response = await agent
      .post(`/api/products/${productId}/images`)
      .field("sourceNote", "Own photo")
      .attach("images", await photo(), "front.png")
      .expect(201);

    expect(response.body).toHaveLength(1);
    expect(response.body[0].isPrimary).toBe(true);
    expect(response.body[0].fileKey).toBeUndefined();

    const row = await prisma.productImage.findFirstOrThrow();
    expect(fs.existsSync(imagePath(row.fileKey, "thumb"))).toBe(true);
    expect(fs.existsSync(imagePath(row.fileKey, "medium"))).toBe(true);
    await agent.get(`/api/images/${row.id}/thumb`).expect(200).expect("Content-Type", /image\/webp/);

    const products = await agent.get("/api/products").expect(200);
    expect(products.body.items[0].images).toEqual([
      expect.objectContaining({ id: row.id, variantId: null, isPrimary: true }),
    ]);
    const single = await agent.get(`/api/products/${productId}`).expect(200);
    expect(single.body.images[0].id).toBe(row.id);

    const stockViewer = await loginWith(["stock.view"], "stock-viewer@example.com");
    const stock = await stockViewer.get("/api/stock/summary").expect(200);
    expect(stock.body.items[0].images[0].id).toBe(row.id);
  });

  it("rejects invalid image bytes without saving files or rows", async () => {
    const agent = await loginWith(["catalogue.manage"]);
    await agent
      .post(`/api/products/${productId}/images`)
      .attach("images", Buffer.from("this is not a photo"), "fake.jpg")
      .expect(400);

    expect(await prisma.productImage.count()).toBe(0);
  });

  it("limits each upload to six files", async () => {
    const agent = await loginWith(["catalogue.manage"]);
    const png = await photo();
    const upload = agent.post(`/api/products/${productId}/images`);
    for (let i = 0; i < 7; i += 1) upload.attach("images", png, `${i}.png`);
    const response = await upload.expect(400);
    expect(response.body.error).toMatch(/6 maximum/);
    expect(await prisma.productImage.count()).toBe(0);
  });

  it("keeps exactly one main photo and promotes another when the main one is deleted", async () => {
    const agent = await loginWith(["catalogue.manage"]);
    const png = await photo();
    await agent
      .post(`/api/products/${productId}/images`)
      .attach("images", png, "a.png")
      .attach("images", png, "b.png")
      .expect(201);

    const images = await prisma.productImage.findMany({ orderBy: { position: "asc" } });
    const first = images[0];
    const second = images[1];
    if (!first || !second) throw new Error("Expected two product photos");
    expect(first.isPrimary).toBe(true);
    expect(second.isPrimary).toBe(false);
    await agent.patch(`/api/images/${second.id}`).send({ isPrimary: true }).expect(200);
    expect(await prisma.productImage.count({ where: { isPrimary: true } })).toBe(1);
    expect((await prisma.productImage.findUniqueOrThrow({ where: { id: second.id } })).isPrimary).toBe(true);

    await agent.delete(`/api/images/${second.id}`).expect(200);
    expect(fs.existsSync(imagePath(second.fileKey, "thumb"))).toBe(false);
    expect((await prisma.productImage.findUniqueOrThrow({ where: { id: first.id } })).isPrimary).toBe(true);
  });

  it("only attaches photos to variants of the same product", async () => {
    const agent = await loginWith(["catalogue.manage"]);
    await agent
      .post(`/api/products/${productId}/images`)
      .field("variantId", String(variantId + 999))
      .attach("images", await photo(), "wrong-variant.png")
      .expect(400);
    await agent
      .post(`/api/products/${productId}/images`)
      .field("variantId", String(variantId))
      .attach("images", await photo(), "red.png")
      .expect(201);

    const image = await prisma.productImage.findFirstOrThrow();
    expect(image.variantId).toBe(variantId);
    expect(image.isPrimary).toBe(false);
  });

  it("reorders every photo and rejects incomplete order lists", async () => {
    const agent = await loginWith(["catalogue.manage", "catalogue.view"]);
    const png = await photo();
    await agent
      .post(`/api/products/${productId}/images`)
      .attach("images", png, "a.png")
      .attach("images", png, "b.png")
      .expect(201);
    const ids = (await prisma.productImage.findMany({ orderBy: { position: "asc" } })).map((image) => image.id);

    await agent.put(`/api/products/${productId}/images/order`).send({ imageIds: [ids[0]] }).expect(400);
    const response = await agent
      .put(`/api/products/${productId}/images/order`)
      .send({ imageIds: [ids[1], ids[0]] })
      .expect(200);
    expect(response.body.map((image: { id: number }) => image.id)).toEqual([ids[1], ids[0]]);
  });

  it("allows stock viewers to view images, while blocking unauthorized access and uploads", async () => {
    const manager = await loginWith(["catalogue.manage"], "manager@example.com");
    await manager
      .post(`/api/products/${productId}/images`)
      .attach("images", await photo(), "a.png")
      .expect(201);
    const image = await prisma.productImage.findFirstOrThrow();

    await request(app).get(`/api/images/${image.id}/thumb`).expect(401);
    const viewer = await loginWith(["stock.view"], "viewer@example.com");
    await viewer.get(`/api/images/${image.id}/thumb`).expect(200);
    await viewer
      .post(`/api/products/${productId}/images`)
      .attach("images", await photo(), "b.png")
      .expect(403);
    const nobody = await loginWith([], "nobody@example.com");
    await nobody.get(`/api/images/${image.id}/thumb`).expect(403);
  });

  it("removes product image files when the product is deleted", async () => {
    const agent = await loginWith(["catalogue.manage"]);
    await agent
      .post(`/api/products/${productId}/images`)
      .attach("images", await photo(), "delete-me.png")
      .expect(201);
    const image = await prisma.productImage.findFirstOrThrow();
    expect(fs.existsSync(imagePath(image.fileKey, "medium"))).toBe(true);

    await agent.delete(`/api/products/${productId}`).expect(204);
    expect(fs.existsSync(imagePath(image.fileKey, "thumb"))).toBe(false);
    expect(fs.existsSync(imagePath(image.fileKey, "medium"))).toBe(false);
  });
});
