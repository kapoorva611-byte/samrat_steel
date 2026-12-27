import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { prisma } from "../../db.js";
import { resetDb } from "../../tests/helpers.js";
import { loginWith } from "../../tests/login.js";

let brandId: number;
let categoryId: number;
const MANAGE = ["catalogue.manage", "catalogue.view"];

beforeEach(async () => {
  await resetDb();
  brandId = (await prisma.brand.create({ data: { name: "Nilkamal" } })).id;
  categoryId = (await prisma.category.create({ data: { name: "Chairs" } })).id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("catalogue upgrade: model details", () => {
  it("stores model code, series, dimensions and specifications exactly as given", async () => {
    const agent = await loginWith(MANAGE);
    const res = await agent
      .post("/api/products")
      .send({
        name: "Crystal PC",
        brandId,
        categoryId,
        modelCode: "CHR2213",
        series: "Crystal",
        dimensions: { width: 613, depth: 610, height: 804 },
        specifications: [{ label: "Material", value: "Polycarbonate" }],
        variants: [{ colourCode: "28" }],
      })
      .expect(201);

    expect(res.body.modelCode).toBe("CHR2213");
    expect(res.body.series).toBe("Crystal");
    expect(res.body.dimensions).toEqual({ width: 613, depth: 610, height: 804 });
    expect(res.body.specifications).toEqual([{ label: "Material", value: "Polycarbonate" }]);
  });

  it("refuses unknown dimension names and impossible sizes", async () => {
    const agent = await loginWith(MANAGE);
    const base = { name: "Bad", brandId, categoryId, variants: [{}] };
    await agent.post("/api/products").send({ ...base, dimensions: { weight: 5 } }).expect(400);
    await agent.post("/api/products").send({ ...base, dimensions: { height: -3 } }).expect(400);
    await agent.post("/api/products").send({ ...base, dimensions: { height: 12.5 } }).expect(400);
    expect(await prisma.product.count()).toBe(0);
  });

  it("refuses the same model code twice for one brand, but allows it for another brand", async () => {
    const agent = await loginWith(MANAGE);
    const supreme = await prisma.brand.create({ data: { name: "Supreme" } });

    await agent.post("/api/products").send({ name: "A", brandId, categoryId, modelCode: "CHR2213", variants: [{}] }).expect(201);
    await agent.post("/api/products").send({ name: "B", brandId, categoryId, modelCode: "chr2213", variants: [{}] }).expect(409);
    await agent.post("/api/products").send({ name: "C", brandId: supreme.id, categoryId, modelCode: "CHR2213", variants: [{}] }).expect(201);
  });

  it("allows two brands to have a model with the same name (Hexa)", async () => {
    const agent = await loginWith(MANAGE);
    const supreme = await prisma.brand.create({ data: { name: "Supreme" } });
    await agent.post("/api/products").send({ name: "Hexa", brandId, categoryId, variants: [{}] }).expect(201);
    await agent.post("/api/products").send({ name: "Hexa", brandId: supreme.id, categoryId, variants: [{}] }).expect(201);
  });

  it("edits model details, and null clears a field", async () => {
    const agent = await loginWith(MANAGE);
    const created = await agent
      .post("/api/products")
      .send({ name: "Hexa", brandId, categoryId, series: "Mid back", dimensions: { height: 845 }, variants: [{}] })
      .expect(201);

    const res = await agent
      .patch(`/api/products/${created.body.id}`)
      .send({ modelCode: "HX1", series: null, dimensions: { width: 550, depth: 590, height: 845 } })
      .expect(200);
    expect(res.body.modelCode).toBe("HX1");
    expect(res.body.series).toBeNull();
    expect(res.body.dimensions).toEqual({ width: 550, depth: 590, height: 845 });

    const cleared = await agent.patch(`/api/products/${created.body.id}`).send({ dimensions: null }).expect(200);
    expect(cleared.body.dimensions).toBeNull();
  });

  it("finds products by model code, series or colour code", async () => {
    const agent = await loginWith(MANAGE);
    await agent
      .post("/api/products")
      .send({ name: "Hexa", brandId, categoryId, modelCode: "ZZ-77", series: "Midback", variants: [{ colour: "Black", colourCode: "35" }] })
      .expect(201);

    for (const term of ["zz-77", "midback", "35"]) {
      const res = await agent.get(`/api/products?search=${term}`).expect(200);
      expect(res.body.total).toBe(1);
    }

    expect((await agent.get("/api/products?modelCode=zz-77").expect(200)).body.total).toBe(1);
    expect((await agent.get("/api/products?colour=black").expect(200)).body.total).toBe(1);
    expect((await agent.get("/api/products?colour=35").expect(200)).body.total).toBe(1);
    expect((await agent.get(`/api/products?brandId=${brandId}&categoryId=${categoryId}`).expect(200)).body.total).toBe(1);
  });
});

describe("catalogue upgrade: colour variants", () => {
  it("keeps manufacturer colour codes as text, including leading zeros", async () => {
    const agent = await loginWith(MANAGE);
    const res = await agent
      .post("/api/products")
      .send({
        name: "Trendy",
        brandId,
        categoryId,
        variants: [{ colourCode: "08" }, { colourCode: "23" }, { colourCode: "35" }, { colourCode: "89" }],
      })
      .expect(201);

    expect(res.body.variants.map((v: { colourCode: string }) => v.colourCode)).toEqual(["08", "23", "35", "89"]);
    expect(res.body.variants[0].colour).toBeNull();
    expect(res.body.variants[0].swatchHex).toBeNull();
  });

  it("stores an approximate swatch, and refuses a bad colour value", async () => {
    const agent = await loginWith(MANAGE);
    const ok = await agent
      .post("/api/products")
      .send({ name: "A", brandId, categoryId, variants: [{ colourCode: "23", swatchHex: "#56453C" }] })
      .expect(201);
    expect(ok.body.variants[0].swatchHex).toBe("#56453c");

    await agent
      .post("/api/products")
      .send({ name: "B", brandId, categoryId, variants: [{ colourCode: "23", swatchHex: "brown" }] })
      .expect(400);
  });

  it("refuses two variants with the same colour code and size", async () => {
    const agent = await loginWith(MANAGE);
    await agent
      .post("/api/products")
      .send({ name: "A", brandId, categoryId, variants: [{ colourCode: "23" }, { colourCode: "23" }] })
      .expect(400);
    // the same code in a different size is a different variant
    await agent
      .post("/api/products")
      .send({ name: "B", brandId, categoryId, variants: [{ colourCode: "23", size: "King" }, { colourCode: "23", size: "Queen" }] })
      .expect(201);
  });

  it("keeps sizes with their own dimensions (beds, wardrobes)", async () => {
    const agent = await loginWith(MANAGE);
    const res = await agent
      .post("/api/products")
      .send({
        name: "Riga-Calipso",
        brandId,
        categoryId,
        variants: [
          { size: "King", dimensions: { width: 1927, depth: 2114, height: 1000 }, specifications: [{ label: "Mattress size", value: "1840 x 2000" }] },
          { size: "Queen", dimensions: { width: 1627, depth: 2114, height: 1000 } },
        ],
      })
      .expect(201);
    expect(res.body.variants[0].dimensions).toEqual({ width: 1927, depth: 2114, height: 1000 });
    expect(res.body.variants[0].specifications[0].label).toBe("Mattress size");
  });

  it("edits a variant, and will not make it match another variant", async () => {
    const agent = await loginWith(MANAGE, "owner@example.test", "Admin");
    const created = await agent
      .post("/api/products")
      .send({ name: "A", brandId, categoryId, variants: [{ colourCode: "8" }, { colourCode: "23" }] })
      .expect(201);
    const [first, second] = created.body.variants;

    const ok = await agent
      .patch(`/api/variants/${first.id}`)
      .send({ colour: "Deep Blue", swatchHex: "#0065b2", listPrice: "850.00" })
      .expect(200);
    expect(ok.body.colour).toBe("Deep Blue");
    expect(ok.body.swatchHex).toBe("#0065b2");

    await agent.patch(`/api/variants/${first.id}`).send({ colourCode: "23" }).expect(400);
    const cleared = await agent.patch(`/api/variants/${second.id}`).send({ swatchHex: null, listPrice: null }).expect(200);
    expect(cleared.body.swatchHex).toBeNull();
  });
});

describe("catalogue upgrade: brand colour palette", () => {
  it("remembers a colour for the brand when asked, and updates it later", async () => {
    const agent = await loginWith(MANAGE);
    await agent
      .post("/api/products")
      .send({
        name: "A",
        brandId,
        categoryId,
        variants: [
          { colourCode: "23", colour: "Season Rust Brown", swatchHex: "#56453c", rememberColour: true },
          { colourCode: "8", rememberColour: false },
        ],
      })
      .expect(201);

    const list = await agent.get(`/api/brands/${brandId}/colours`).expect(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ code: "23", name: "Season Rust Brown", swatchHex: "#56453c" });

    await agent.put(`/api/brands/${brandId}/colours/23`).send({ shortCode: "SRB" }).expect(200);
    const again = await agent.get(`/api/brands/${brandId}/colours`).expect(200);
    expect(again.body[0]).toMatchObject({ shortCode: "SRB", name: "Season Rust Brown" });
  });

  it("sorts codes as numbers and needs the right permission", async () => {
    const manager = await loginWith(MANAGE, "m@example.com");
    for (const code of ["35", "8", "100", "23"]) {
      await manager.put(`/api/brands/${brandId}/colours/${code}`).send({ name: `c${code}` }).expect(200);
    }
    const list = await manager.get(`/api/brands/${brandId}/colours`).expect(200);
    expect(list.body.map((c: { code: string }) => c.code)).toEqual(["8", "23", "35", "100"]);

    const viewer = await loginWith(["catalogue.view"], "v@example.com");
    await viewer.get(`/api/brands/${brandId}/colours`).expect(200);
    await viewer.put(`/api/brands/${brandId}/colours/9`).send({ name: "x" }).expect(403);
  });
});

describe("catalogue upgrade: existing records keep working", () => {
  it("loads, edits and extends a product created before the upgrade", async () => {
    // a product made the old way: no model code, no colour code, no dimensions
    const old = await prisma.product.create({
      data: {
        name: "Chair 2001",
        brandId,
        categoryId,
        variants: { create: [{ sku: "NK-2001-GRN", colour: "Green", listPrice: "850.00" }] },
      },
      include: { variants: true },
    });
    const agent = await loginWith(MANAGE);

    const loaded = await agent.get(`/api/products/${old.id}`).expect(200);
    expect(loaded.body.modelCode).toBeNull();
    expect(loaded.body.variants[0]).toMatchObject({ colour: "Green", colourCode: null, swatchHex: null, listPrice: "850" });

    await agent.patch(`/api/variants/${old.variants[0]!.id}`).send({ colourCode: "37" }).expect(200);
    const more = await agent
      .post(`/api/products/${old.id}/variants`)
      .send({ variants: [{ colour: "White", colourCode: "1" }] })
      .expect(201);
    expect(more.body.variants).toHaveLength(2);
  });
});
