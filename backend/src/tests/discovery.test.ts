import { afterAll, beforeEach, expect, it } from "vitest";
import { prisma } from "../db.js";
import { loginWith } from "./login.js";
import { resetDb } from "./helpers.js";

beforeEach(resetDb);
afterAll(async()=>{await prisma.$disconnect();});

async function setup() {
  const team = await loginWith(["catalogue.view","stock.view","stock.transfer","stock.request"]);
  const owner = await loginWith(["catalogue.view","stock.manage","stock.view","purchases.manage","dashboard.view","stock.transfer"],"owner@example.test");
  const staff = await prisma.user.findUniqueOrThrow({where:{email:"tester@example.com"}});
  const home = await prisma.godown.create({data:{name:"Shop",type:"SHOWROOM",assignments:{create:{userId:staff.id}}}});
  const other = await prisma.godown.create({data:{name:"Private"}});
  const product=await prisma.product.create({data:{
    name:"Clover", modelCode:"S-30", description:"Internal purchase details",
    brand:{create:{name:"Supreme"}}, category:{create:{name:"Chairs"}},
    specifications:[{label:"Material",value:"Wood"},{label:"Supplier",value:"Secret"}],
    variants:{create:[
      {sku:"RC1",colour:"Red",swatchHex:"#ff0000",listPrice:900,reorderLevel:10,manufacturerAvailability:"AVAILABLE_ON_REQUEST"},
      {sku:"BC1",colour:"Blue"},
    ]},
  },include:{variants:{orderBy:{id:"asc"}}}});
  const variantId=product.variants[0]!.id;
  const godownId=home.id;
  await prisma.stockLevel.createMany({data:[
    {variantId,godownId,quantity:2,countedAt:new Date()},
    {variantId,godownId:other.id,quantity:4},
  ]});
  return {team,owner,staff,product,variantId,godownId,other};
}

it("searches across words and spelling errors without exposing other locations or financial information",async()=>{
  const {team,product,variantId,godownId,other,staff}=await setup();
  for (const q of ["Supreme red chair","suprem red chair","supreem clover","RC1","S-30"]){
    const {body}=await team.get("/api/products/search").query({q}).expect(200);
    expect(body.items[0]).toMatchObject({id:variantId,total:2,locations:[{name:"Shop",quantity:2}]});
    expect(JSON.stringify(body)).not.toContain("Private");
  }
  const {body}=await team.get("/api/products/"+product.id+"/display").expect(200);
  expect(body.specifications).toEqual([{label:"Material",value:"Wood"}]);
  expect(JSON.stringify(body)).not.toMatch(/price|supplier|Secret|Internal|quantity|sku|godown|cost|stockLevels/i);
  expect(body.variants[0].availability).toBe("In stock");
  expect(body.variants[1].availability).toBe("Check availability");
  const alt=await prisma.product.create({data:{name:"Cloud",categoryId:product.categoryId,brandId:product.brandId,
    variants:{create:{sku:"ALT",colour:"Red",stockLevels:{create:{godownId:other.id,quantity:6}}}}},include:{variants:true}});
  const url="/api/products/"+product.id+"/similar";
  expect((await team.get(url).expect(200)).body).toEqual([]);
  await prisma.stockLevel.create({data:{variantId:alt.variants[0]!.id,godownId,quantity:1}});
  expect((await team.get(url).expect(200)).body[0].id).toBe(alt.id);
  await prisma.stockTransfer.create({data:{variantId,fromGodownId:other.id,toGodownId:godownId,quantity:1,requestedById:staff.id,status:"IN_TRANSIT"}});
  expect((await team.get("/api/dashboard/operations").expect(200)).body).toMatchObject({outgoing:0,incoming:1});
  await team.get("/api/dashboard/suggested").expect(403);
  await team.get("/api/dashboard/slow").expect(403);
  const stranger=await loginWith(["stock.view"],"no-catalogue@example.test");
  await stranger.get("/api/products/search?q=chair").expect(403);
  await stranger.get("/api/products/"+product.id+"/display").expect(403);
});

it("accounts for partial deliveries and excludes untracked stock from slow sellers",async()=>{
  const {owner,variantId,godownId,staff}=await setup();
  const invoice=await prisma.purchaseInvoice.create({data:{
    supplierId:(await prisma.supplier.create({data:{name:"Local supplier"}})).id,invoiceNumber:"S1",invoiceNumberNormalized:"s1",
    recordedById:staff.id,destinationGodownId:godownId,lines:{create:{variantId,invoiceQuantity:6}},
  },include:{lines:true}});
  await prisma.goodsReceipt.create({data:{invoiceId:invoice.id,godownId,submittedById:staff.id,status:"APPROVED",
    lines:{create:{invoiceLineId:invoice.lines[0]!.id,physicallyReceivedQty:4,usableQty:2,damagedQty:2,approvedQty:2}}}});
  const result=(await owner.get("/api/dashboard/suggested").expect(200)).body;
  expect(result.items).toHaveLength(1);
  expect(result.items[0]).toMatchObject({supplier:"Local supplier",available:6,outstanding:2,suggested:2});
  const slow="/api/dashboard/slow?days=90";
  expect((await owner.get(slow).expect(200)).body.items).toEqual([]);
  const createdAt=new Date(Date.now()-95*86400000);
  await prisma.stockMovement.create({data:{variantId,godownId,reason:"SALE",quantityChange:-1,createdAt}});
  expect((await owner.get(slow).expect(200)).body.items).toEqual([]);
  await prisma.productVariant.update({where:{id:variantId},data:{createdAt}});
  await prisma.stockLevel.updateMany({where:{variantId},data:{countedAt:createdAt}});
  expect((await owner.get(slow).expect(200)).body.items).toMatchObject([{sku:"RC1",location:"Shop",quantity:2}]);
});

it("serialises repeated direct receipt submissions per employee",async()=>{
  const {owner,godownId,variantId}=await setup();
  const send=(quantity:number)=>owner.post("/api/stock/receipts").set("Idempotency-Key","same-manual-receipt-123").send({variantId,godownId,quantity});
  await Promise.all([send(3).expect(201),send(3).expect(201)]);
  await send(7).expect(409);
  expect(await prisma.stockMovement.count()).toBe(1);
  expect((await prisma.stockLevel.findFirstOrThrow({where:{variantId,godownId}})).quantity).toBe(5);
});
