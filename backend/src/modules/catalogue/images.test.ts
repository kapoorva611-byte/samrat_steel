import fs from "node:fs";
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import request from "supertest";
import sharp from "sharp";
import { processImage } from "./image.processing.js";
import { app } from "../../app.js";
import { prisma } from "../../db.js";
import { imagePath, saveObject } from "../../storage/imageStorage.js";
import { resetDb } from "../../tests/helpers.js";
import { loginWith } from "../../tests/login.js";

let productId: number;
let variantId: number;
let otherVariantId: number;

const photo = () =>
  sharp({ create: { width: 640, height: 480, channels: 3, background: "#aa3333" } }).png().toBuffer();

beforeEach(async () => {
  await resetDb();
  const brand = await prisma.brand.create({ data: { name: "Nilkamal" } });
  const category = await prisma.category.create({ data: { name: "Chairs" } });
  const product = await prisma.product.create({
    data: { name: "Chair 2001", brandId: brand.id, categoryId: category.id,
      variants: { create: [{ sku: "T-1", colour: "Red" }, { sku: "T-2", colour: "Blue" }] } },
    include: { variants: true },
  });
  productId = product.id;
  variantId = product.variants[0]!.id;
  otherVariantId = product.variants[1]!.id;
});
afterAll(async () => {
  fs.rmSync(process.env.UPLOAD_DIR!, { recursive: true, force: true });
  await prisma.$disconnect();
});

describe("product photos", () => {
  it("limits WebP dimensions, generates small previews and never enlarges a small photo", async () => {
    for (const [width, height] of [[1600, 900], [32, 20]] as const) {
      const source = await sharp({ create: { width, height, channels: 3, background: "#999933" } }).png().toBuffer();
      const { medium, thumb } = await processImage(source, "chair.png");
      expect(await sharp(medium).metadata()).toMatchObject({
        format: "webp", width: Math.min(800, width), height: Math.min(450, height),
      });
      expect(await sharp(thumb).metadata()).toMatchObject({ format: "webp", width: Math.min(200, width) });
      expect(medium.length).toBeLessThan(100 * 1024);
    }
  });
  it("does not use hard-coded credentials when object storage credentials are incomplete", async () => {
    const previous = {
      endpoint: process.env.OBJECT_STORAGE_ENDPOINT,
      bucket: process.env.OBJECT_STORAGE_BUCKET,
      access: process.env.OBJECT_STORAGE_ACCESS_KEY,
      secret: process.env.OBJECT_STORAGE_SECRET_KEY,
    };
    process.env.OBJECT_STORAGE_ENDPOINT = "http://127.0.0.1:9000";
    process.env.OBJECT_STORAGE_BUCKET = "audit-bucket";
    process.env.OBJECT_STORAGE_ACCESS_KEY = "configured-access-key";
    delete process.env.OBJECT_STORAGE_SECRET_KEY;
    try {
      await expect(saveObject("audit-object", Buffer.from("test"), "text/plain")).rejects.toThrow("Set both OBJECT_STORAGE_ACCESS_KEY and OBJECT_STORAGE_SECRET_KEY");
    } finally {
      if (previous.endpoint === undefined) delete process.env.OBJECT_STORAGE_ENDPOINT; else process.env.OBJECT_STORAGE_ENDPOINT = previous.endpoint;
      if (previous.bucket === undefined) delete process.env.OBJECT_STORAGE_BUCKET; else process.env.OBJECT_STORAGE_BUCKET = previous.bucket;
      if (previous.access === undefined) delete process.env.OBJECT_STORAGE_ACCESS_KEY; else process.env.OBJECT_STORAGE_ACCESS_KEY = previous.access;
      if (previous.secret === undefined) delete process.env.OBJECT_STORAGE_SECRET_KEY; else process.env.OBJECT_STORAGE_SECRET_KEY = previous.secret;
    }
  });

  it("saves a thumbnail and a larger copy, and makes the first photo the main one", async () => {
    const agent = await loginWith(["catalogue.manage", "catalogue.view"]);
    const res = await agent.post(`/api/products/${productId}/images`).field("sourceNote", "Own photo").attach("images", await photo(), "front.png").expect(201);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].isPrimary).toBe(true);
    expect(res.body[0].kind).toBe("PHOTO");
    expect(res.body[0].fileKey).toBeUndefined();
    const row = await prisma.productImage.findFirstOrThrow();
    expect(fs.existsSync(imagePath(row.fileKey, "thumb"))).toBe(true);
    await agent.get(`/api/images/${row.id}/thumb`).expect(200)
      .expect("Content-Type", /image\/webp/).expect("Cache-Control", /private/).expect("Vary", /Cookie/);
    await agent.post(`/api/products/${productId}/images`).attach("images", await photo(), "retry.png").expect(201);
    expect(await prisma.productImage.count()).toBe(1);
  });
  it("refuses files that are not photos", async () => {
    const agent = await loginWith(["catalogue.manage"]);
    await agent.post(`/api/products/${productId}/images`).attach("images", Buffer.from("not a photo"), "fake.jpg").expect(400);
    expect(await prisma.productImage.count()).toBe(0);
  });
  it("keeps exactly one main photo", async () => {
    const agent = await loginWith(["catalogue.manage"]);
    const png = await photo();
    await agent.post(`/api/products/${productId}/images`).attach("images", png, "a.png").attach("images", png, "b.png").expect(201);
    const [first, second] = await prisma.productImage.findMany({ orderBy: { position: "asc" } });
    expect(first!.isPrimary).toBe(true);
    expect(imagePath(first!.fileKey, "medium")).toBe(imagePath(second!.fileKey, "medium"));
    await agent.patch(`/api/images/${second!.id}`).send({ isPrimary: true }).expect(200);
    expect(await prisma.productImage.count({ where: { isPrimary: true } })).toBe(1);
    await agent.delete(`/api/images/${second!.id}`).expect(200);
    expect(fs.existsSync(imagePath(first!.fileKey, "medium"))).toBe(true);
    expect((await prisma.productImage.findUniqueOrThrow({ where: { id: first!.id } })).isPrimary).toBe(true);
  });
  it("reorders photos", async () => {
    const agent = await loginWith(["catalogue.manage", "catalogue.view"]);
    const png = await photo();
    await agent.post(`/api/products/${productId}/images`).attach("images", png, "a.png").attach("images", png, "b.png").expect(201);
    const ids = (await prisma.productImage.findMany({ orderBy: { position: "asc" } })).map((i) => i.id);
    await agent.put(`/api/products/${productId}/images/order`).send({ imageIds: [ids[0]] }).expect(400);
    const res = await agent.put(`/api/products/${productId}/images/order`).send({ imageIds: [ids[1], ids[0]] }).expect(200);
    expect(res.body.map((i: { id: number }) => i.id)).toEqual([ids[1], ids[0]]);
  });
  it("keeps the wrong people out", async () => {
    const owner = await loginWith(["catalogue.manage"], "owner@example.com");
    await owner.post(`/api/products/${productId}/images`).attach("images", await photo(), "a.png").expect(201);
    const row = await prisma.productImage.findFirstOrThrow();
    await request(app).get(`/api/images/${row.id}/thumb`).expect(401);
    const viewer = await loginWith(["stock.view"], "viewer@example.com");
    await viewer.get(`/api/images/${row.id}/thumb`).expect(200);
    await viewer.post(`/api/products/${productId}/images`).attach("images", await photo(), "b.png").expect(403);
  });
});

describe("colour samples", () => {
  it("needs a variant, and one file at a time", async () => {
    const agent = await loginWith(["catalogue.manage"]);
    const png = await photo();
    await agent.post(`/api/products/${productId}/images`).field("kind", "COLOUR_SAMPLE").attach("images", png, "a.png").expect(400);
    await agent.post(`/api/products/${productId}/images`).field("kind", "COLOUR_SAMPLE").field("variantId", String(variantId))
      .attach("images", png, "a.png").attach("images", png, "b.png").expect(400);
    expect(await prisma.productImage.count()).toBe(0);
  });

  it("is never the main photo, and a new sample replaces the old one", async () => {
    const agent = await loginWith(["catalogue.manage"]);
    const png = await photo();
    await agent.post(`/api/products/${productId}/images`).field("kind", "COLOUR_SAMPLE").field("variantId", String(variantId))
      .field("sourceNote", "Manufacturer colour card").attach("images", png, "s1.png").expect(201);
    const first = await prisma.productImage.findFirstOrThrow();
    expect(first).toMatchObject({ kind: "COLOUR_SAMPLE", isPrimary: false, variantId });

    await agent.post(`/api/products/${productId}/images`).field("kind", "COLOUR_SAMPLE").field("variantId", String(variantId))
      .attach("images", png, "s2.png").expect(201);
    const samples = await prisma.productImage.findMany({ where: { kind: "COLOUR_SAMPLE" } });
    expect(samples).toHaveLength(1);
    expect(samples[0]!.id).not.toBe(first.id);
    expect(fs.existsSync(imagePath(first.fileKey, "thumb"))).toBe(false); // old files removed
  });

  it("does not disturb the photos: main photo, and their order", async () => {
    const agent = await loginWith(["catalogue.manage", "catalogue.view"]);
    const png = await photo();
    await agent.post(`/api/products/${productId}/images`).attach("images", png, "a.png").attach("images", png, "b.png").expect(201);
    await agent.post(`/api/products/${productId}/images`).field("kind", "COLOUR_SAMPLE").field("variantId", String(otherVariantId)).attach("images", png, "s.png").expect(201);

    expect(await prisma.productImage.count({ where: { isPrimary: true } })).toBe(1);
    const photos = (await prisma.productImage.findMany({ where: { kind: "PHOTO" }, orderBy: { position: "asc" } })).map((i) => i.id);
    // the order list only needs the photos
    await agent.put(`/api/products/${productId}/images/order`).send({ imageIds: [photos[1], photos[0]] }).expect(200);
  });

  it("cannot be made main or moved to another variant", async () => {
    const agent = await loginWith(["catalogue.manage"]);
    await agent.post(`/api/products/${productId}/images`).field("kind", "COLOUR_SAMPLE").field("variantId", String(variantId)).attach("images", await photo(), "s.png").expect(201);
    const sample = await prisma.productImage.findFirstOrThrow();
    await agent.patch(`/api/images/${sample.id}`).send({ isPrimary: true }).expect(400);
    await agent.patch(`/api/images/${sample.id}`).send({ variantId: null }).expect(400);
    await agent.patch(`/api/images/${sample.id}`).send({ sourceNote: "From the 2026 colour card" }).expect(200);
  });

  it("goes away with its product", async () => {
    const agent = await loginWith(["catalogue.manage"]);
    await agent.post(`/api/products/${productId}/images`).field("kind", "COLOUR_SAMPLE").field("variantId", String(variantId)).attach("images", await photo(), "s.png").expect(201);
    const sample = await prisma.productImage.findFirstOrThrow();
    await agent.delete(`/api/products/${productId}`).expect(204);
    expect(await prisma.productImage.count()).toBe(0);
    expect(fs.existsSync(imagePath(sample.fileKey, "thumb"))).toBe(false);
  });
});
