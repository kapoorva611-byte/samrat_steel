import { afterAll, beforeEach, expect, it } from "vitest";
import { prisma } from "../db.js";
import { resetDb } from "./helpers.js";
import { loginWith } from "./login.js";
import { template } from "../modules/spreadsheets.js";
import sharp from "sharp";
import * as XLSX from "xlsx";

const rights = ["catalogue.manage","catalogue.view","stock.manage","stock.view","dashboard.view","purchases.manage"];
beforeEach(resetDb);
afterAll(async()=>{await prisma.$disconnect()});
async function setup() {
  const admin=await loginWith(rights,"admin@example.test");
  const main=await prisma.godown.create({data:{name:"Main"}});
  const other=await prisma.godown.create({data:{name:"Branch"}});
  const upload=await admin.post("/api/catalogue-imports").attach("file",template("catalogue"),"catalogue.xlsx").expect(201);
  expect(upload.body.rows).toHaveLength(2);
  expect(await prisma.product.count()).toBe(0);
  const finalize=()=>admin.post("/api/catalogue-imports/"+upload.body.id+"/finalize").send({approveAll:true}).expect(200);
  expect((await finalize()).body.newVariants).toBe(3);
  expect((await finalize()).body.imported).toBe(0);
  return {admin,main,other};
}
it("imports model details, real formatted codes and multiple variants without adding inventory",async()=>{
  const {admin}=await setup();
  for (const route of ["catalogue-imports","stock/imports","purchases/imports"]) {
    await admin.get("/api/"+route+"/template").expect(200).expect("Content-Disposition",/xlsx/);
  }
  await admin.post("/api/catalogue-imports").attach("file",template("catalogue"),"renamed.xlsx").expect(409);
  const product=(await admin.get("/api/products?search=AST-10").expect(200)).body.items[0];
  expect(product.specifications[0]).toEqual({label:"Material",value:"Steel"});
  expect(product.variants[0]).toMatchObject({colourCode:"08",listPrice:"1850"});
  expect(await prisma.stockLevel.count()).toBe(0);
  expect(await prisma.stockMovement.count()).toBe(0);
  for (const search of ["AST-10","black","Riverwood","Chairs"]) {
    const result=await admin.get("/api/stock/summary").query({search}).expect(200);
    expect(result.body.items[0].variants[0]).toMatchObject({totalUnits:0,counted:false});
  }
  const first = await admin.get("/api/stock/summary?pageSize=1&status=uncounted").expect(200);
  const next = await admin.get("/api/stock/summary?pageSize=1&page=2").expect(200);
  expect(first.body).toMatchObject({page:1, pageSize:1, productCount:2, variantCount:3, totalUnits:0});
  expect(first.body.items).toHaveLength(1);
  expect(next.body.items[0].productId).not.toBe(first.body.items[0].productId);
  await admin.get("/api/stock/summary?pageSize=101").expect(400);
  const csv="Brand,Category,Product Name,Model Code,SKU,Colour,Colour Code,Size\nRiverwood,Chairs,Dining Chair,AST-10,ast-10-bk,Black,08,Standard\nRiverwood,Chairs,Dining Chair,AST-10,AST-GR,Green,17,Standard\nOther,Chairs,Wrong,,AST-10-RD,,,\nOther,Tables,Desk,,,,,\n";
  const stage=await admin.post("/api/catalogue-imports").attach("file",Buffer.from(csv),"new.csv").expect(201);
  expect(stage.body.rows.filter((r:{error:string})=>r.error)).toHaveLength(1);
  await admin.post("/api/catalogue-imports/"+stage.body.id+"/finalize").send({approveAll:true}).expect(200);
  expect(await prisma.product.count()).toBe(3);
  expect(await prisma.productVariant.count()).toBe(5);
  await admin.patch("/api/products/"+product.id).send({description:"Manual edit"}).expect(200);
  await admin.patch("/api/variants/"+product.variants[0].id).send({size:"Large",manufacturerAvailability:"AVAILABLE"}).expect(200);
  const edited=(await admin.get("/api/products/"+product.id).expect(200)).body;
  expect(edited.description).toBe("Manual edit");
  expect(edited.variants[0]).toMatchObject({size:"Large",manufacturerAvailability:"AVAILABLE"});
});
it("imports over 1,000 models",async()=>{
  const agent=await loginWith(rights);
  const sheet=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(sheet,XLSX.utils.aoa_to_sheet([["Brand","Category","Model Code"],...Array.from({length:1001},(_,i)=>["Test","Chairs","C-"+i])]),"Models");
  const result=await agent.post("/api/catalogue-imports").attach("file",XLSX.write(sheet,{type:"buffer",bookType:"xlsx"}) as Buffer,"large.xlsx").expect(201);
  const saved=await agent.post("/api/catalogue-imports/"+result.body.id+"/finalize").send({approveAll:true}).expect(200);
  expect(saved.body.imported).toBe(1001);
  expect(await prisma.productVariant.count()).toBe(1001);
},130000);
it("checks duplicate files, stale counts, zero counts, concurrent approvals and rollback",async()=>{
  const {admin,main,other}=await setup();
  const preview=(mode:string,csv?:string)=>admin.post("/api/stock/imports/preview").field("godownId",main.id).field("mode",mode).attach("file",csv?Buffer.from(csv):template("stock"),csv?"stock.csv":"stock.xlsx");
  const approve=(id:number)=>admin.post("/api/stock/imports/"+id+"/approve");
  const invalid=await preview("ADD","SKU,Qty\nunknown,5\nLK-20,-1\nLK-20,4").expect(200);
  expect(invalid.body.id).toBeNull();
  const opening=(await preview("OPENING").expect(200)).body;
  expect(opening.rows[0]).toMatchObject({current:0,quantity:15,result:15});
  expect(await prisma.stockMovement.count()).toBe(0);
  const results=await Promise.all([approve(opening.id),approve(opening.id)]);
  expect(results.map(r=>r.status).sort()).toEqual([200,409]);
  expect(await prisma.stockMovement.count()).toBe(2);
  expect((await admin.get("/api/stock/summary?search=LK-20")).body.items[0].variants[0]).toMatchObject({counted:true,totalUnits:0});
  expect((await preview("OPENING")).body.id).toBeNull();
  const csv="SKU,Quantity\nast-10-bk,5\nLK-20,2";
  const add=(await preview("ADD",csv)).body;
  expect(add.rows[0]).toMatchObject({current:15,result:20});
  const stale=(await preview("ADD","SKU,Quantity\nLK-20,3")).body;
  await prisma.$executeRawUnsafe('ALTER TABLE stock_movements ADD CONSTRAINT synthetic_failure CHECK ("quantityChange" <> 2)');
  try { await approve(add.id).expect(500); }
  finally { await prisma.$executeRawUnsafe("ALTER TABLE stock_movements DROP CONSTRAINT synthetic_failure"); }
  expect(await prisma.stockMovement.count()).toBe(2);
  expect((await prisma.stockImport.findUniqueOrThrow({where:{id:add.id}})).approvedAt).toBeNull();
  await approve(add.id).expect(200);
  await approve(stale.id).expect(409);
  await preview("ADD",csv).expect(409);
  expect(await prisma.stockLevel.count({where:{godownId:other.id,quantity:{gt:0}}})).toBe(0);
  expect((await admin.get("/api/dashboard/summary")).body.totalUnits).toBe(29);
  expect(await prisma.stockMovement.count({where:{referenceType:"STOCK_IMPORT",createdById:{not:null}}})).toBe(4);
});
it("limits invoices to assigned managers, supports drafts and corrections, credits only usable stock once",async()=>{
  const {admin,main,other}=await setup();
  const manager=await loginWith(["stock.request","stock.view","catalogue.view"],"manager@example.test");
  const user=await prisma.user.findUniqueOrThrow({where:{email:"manager@example.test"}});
  await prisma.godownAssignment.create({data:{userId:user.id,godownId:main.id}});
  const supplier=(await admin.post("/api/purchases/suppliers").send({name:"Riverwood Co."}).expect(201)).body;
  const base="/api/purchases/imports";
  for (const route of [base,"/api/stock/imports/preview","/api/purchases/suppliers","/api/purchases/invoices","/api/products"]) await manager.post(route).expect(403);
  const file=template("invoice");
  const batch=(await admin.post(base).attach("file",file,"lines.xlsx").attach("document",Buffer.from("%PDF-1.4\n%%EOF"),"original.pdf").expect(201)).body;
  await admin.patch(base+"/"+batch.id).send({supplierId:supplier.id,invoiceNumber:"RW-01",invoiceDate:"2026-12-20",destinationGodownId:main.id}).expect(200);
  await admin.get(base+"/"+batch.id+"/source?attachment=1").expect(200).expect("Content-Type",/pdf/);
  await manager.post(base+"/"+batch.id+"/approve").expect(403);
  const invoice=(await admin.post(base+"/"+batch.id+"/approve").expect(201)).body;
  const target="/api/purchases/invoices/"+invoice.id;
  await manager.get(target+"/document").expect(200);
  const line=invoice.lines.find((l:{invoiceQuantity:number})=>l.invoiceQuantity===1000);
  const hidden=await admin.post("/api/purchases/invoices").send({supplierId:supplier.id,invoiceNumber:"RW-02",destinationGodownId:other.id,lines:[{variantId:line.variantId,invoiceQuantity:1}]}).expect(201);
  expect((await manager.get("/api/purchases/invoices")).body).toHaveLength(1);
  const counts={godownId:main.id,lines:[{invoiceLineId:line.id,physicallyReceivedQty:980,damagedQty:10,rejectedQty:0}]};
  await manager.post("/api/purchases/invoices/"+hidden.body.id+"/receipts").send({...counts,godownId:other.id}).expect(403);
  const submit=(change={})=>manager.post(target+"/receipts").send({...counts,...change});
  await submit({lines:[{invoiceLineId:line.id,physicallyReceivedQty:2,damagedQty:2,rejectedQty:1}]}).expect(400);
  expect((await submit({draft:true}).expect(201)).body.status).toBe("DRAFT");
  const profile = (await admin.get("/api/purchases/suppliers/"+supplier.id).expect(200)).body;
  expect(profile.invoices.flatMap((i:{lines:{receiptLines:unknown[]}[]})=>i.lines.flatMap(l=>l.receiptLines))).toHaveLength(0);
  const first=(await submit().expect(201)).body;
  const decide=(id:number,decision="APPROVE")=>admin.post("/api/purchases/receipts/"+id+"/decision").send({decision,rejectionReason:"Check count"});
  await decide(first.id,"RETURN").expect(200);
  const receipt=(await submit({correctionOfId:first.id}).expect(201)).body;
  expect(receipt.lines[0]).toMatchObject({shortageQty:20,usableQty:970});
  expect(await prisma.stockMovement.count()).toBe(0);
  const approvals=await Promise.all([decide(receipt.id),decide(receipt.id)]);
  expect(approvals.map(r=>r.status).sort()).toEqual([200,409]);
  expect(await prisma.goodsReceiptLine.findFirst({where:{goodsReceiptId:receipt.id}})).toMatchObject({balanceBefore:0,balanceAfter:970});
  const rest=(await submit({lines:[{invoiceLineId:line.id,physicallyReceivedQty:20,damagedQty:0,rejectedQty:1}]}).expect(201)).body;
  await decide(rest.id).expect(200);
  expect((await admin.get("/api/dashboard/summary")).body.totalUnits).toBe(989);
  const csv=await admin.post(base).attach("file",Buffer.from("SKU,Quantity,Unit Cost\nLK-20,5,1000"),"lines.csv").expect(201);
  expect(csv.body.lines[0].matchClass).toBe("EXACT");
});
it("stages Excel photos by exact row and waits for rights confirmation",async()=>{
  const admin=await loginWith(rights);
  const archive=XLSX.CFB.read(template("catalogue"),{type:"buffer"});
  function add(path:string,value:string|Buffer) {
    XLSX.CFB.utils.cfb_add(archive,"xl/"+path,Buffer.from(value));
  }
  add("worksheets/_rels/sheet1.xml.rels",'<Relationships><Relationship Id="pic" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="/xl/drawings/drawing1.xml"/></Relationships>');
  add("drawings/drawing1.xml",'<xdr:wsDr><xdr:oneCellAnchor><xdr:from><xdr:col>14</xdr:col><xdr:row>3</xdr:row></xdr:from><xdr:pic><a:blip r:embed="photo"/></xdr:pic></xdr:oneCellAnchor></xdr:wsDr>');
  add("drawings/_rels/drawing1.xml.rels",'<Relationships><Relationship Id="photo" Target="../media/photo.png"/></Relationships>');
  add("media/photo.png",await sharp({create:{width:40,height:40,channels:3,background:"green"}}).png().toBuffer());
  const bytes=XLSX.CFB.write(archive,{type:"buffer",fileType:"zip"});
  const batch=(await admin.post("/api/catalogue-imports").attach("file",bytes,"embedded.xlsx").expect(201)).body;
  const base="/api/catalogue-imports/"+batch.id;
  await admin.post(base+"/finalize").send({approveAll:true}).expect(200);
  const photo=(await admin.get(base).expect(200)).body.images[0];
  const product=await prisma.product.findFirstOrThrow({where:{modelCode:"LK-20"}});
  expect(photo).toMatchObject({proposedProductId:product.id,reviewStatus:"PENDING"});
  expect((await admin.get("/api/catalogue-imports/pending-photos").expect(200)).body)
    .toMatchObject([{id:photo.id,productId:product.id,row:4}]);
  const path=base+"/images/"+photo.id;
  await admin.get(path+"/preview").expect(200);
  await admin.patch(path).send({decision:"APPROVE"}).expect(400);
  expect(await prisma.productImage.count()).toBe(0);
  const approved = await admin.patch(path).send({decision:"APPROVE",rightsStatus:"VERIFIED"}).expect(201);
  const stored = await prisma.productImage.findUniqueOrThrow({where:{id:approved.body.id}});
  expect(stored.fileKey).toBe("import-"+photo.id);
  for (const size of ["thumb","medium"]) {
    const res = await admin.get("/api/images/"+stored.id+"/"+size).expect(200).expect("Content-Type",/image\/webp/);
    expect(await sharp(res.body).metadata()).toMatchObject({format:"webp",width:40,height:40});
  }
  expect(await prisma.productImage.count({where:{productId:product.id}})).toBe(1);
});
it("refreshes stale previews, preserves history and groups distinct models of one product type",async()=>{
  const admin=await loginWith(rights);
  const sheet=Buffer.from("Brand,Category,Product,Model Code,SKU\nWest,Tables,Desk,A,A-1\nWest,Tables,Desk,B,B-1");
  const preview=()=>admin.post("/api/catalogue-imports").attach("file",sheet,"models.csv");
  const initial=(await preview().expect(201)).body;
  await preview().expect(409);
  const brand=await prisma.brand.create({data:{name:"West"}});
  const category=await prisma.category.create({data:{name:"Tables"}});
  await admin.post("/api/products").send({name:"Desk",modelCode:"A",brandId:brand.id,categoryId:category.id,variants:[{sku:"A-1"}]}).expect(201);
  const save=(id:number)=>admin.post("/api/catalogue-imports/"+id+"/finalize").send({approveAll:true});
  await save(initial.id).expect(409);
  const updated=(await preview().expect(201)).body;
  expect((await save(updated.id).expect(200)).body.newVariants).toBe(1);
  expect(await prisma.product.count()).toBe(2);
  expect(await prisma.catalogueImport.count()).toBe(2);
});
it("saves original invoice photos with manually reviewed lines and keeps stock unchanged",async()=>{
  const {admin,main}=await setup();
  const bytes=await sharp({create:{width:100,height:100,channels:3,background:"white"}}).jpeg().toBuffer();
  const base="/api/purchases/imports";
  const batch=(await admin.post(base).attach("file",bytes,"scan.jpg").expect(201)).body;
  expect(batch.lines).toHaveLength(0);
  const path=base+"/"+batch.id;
  const supplier=await prisma.supplier.create({data:{name:"West Furniture"}});
  await admin.patch(path).send({supplierId:supplier.id,invoiceNumber:"WF-001",invoiceDate:"2026-12-20",destinationGodownId:main.id}).expect(200);
  const row=(await admin.post(path+"/lines").send({lineType:"STOCK",matchClass:"UNMATCHED"}).expect(201)).body;
  await admin.post(path+"/approve").expect(400);
  const variant=await prisma.productVariant.findUniqueOrThrow({where:{sku:"LK-20"}});
  await admin.patch(path+"/lines/"+row.id).send({...row,variantId:variant.id,matchClass:"EXACT",quantity:7}).expect(200);
  const invoice=(await admin.post(path+"/approve").expect(201)).body;
  const document=await admin.get("/api/purchases/invoices/"+invoice.id+"/document").expect(200);
  expect(document.body).toEqual(bytes);
  expect(await prisma.stockMovement.count()).toBe(0);
  await admin.post(path+"/approve").expect(409);
});
