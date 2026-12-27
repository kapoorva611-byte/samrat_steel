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
  const admin=await loginWith(rights,"admin@example.test","Admin");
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
  const action=target.replace(/invoices.*/,"receipts/")+receipt.id+"/decision";
  const price={decision:"APPROVE",prices:[{invoiceLineId:line.id,sellingPrice:"1805.50"}]};
  await manager.post(action).send(price).expect(403);
  await admin.post(action).send({...price,prices:[{invoiceLineId:999999,sellingPrice:"50"}]}).expect(400);
  expect(await prisma.variantCost.count()).toBe(0);
  const approvals=await Promise.all([admin.post(action).send(price),admin.post(action).send(price)]);
  expect((await prisma.variantCost.findUniqueOrThrow({where:{variantId:line.variantId}})).purchasePrice.toString()).toBe("1250");
  expect((await prisma.productVariant.findUniqueOrThrow({where:{id:line.variantId}})).listPrice?.toString()).toBe("1805.5");
  const items = (await admin.get("/api/products?browse=true&search=AST-10-BK").expect(200)).body.items;
  expect(items[0].variants.find((v:{id:number})=>v.id===line.variantId).total).toBe(970);
  expect(approvals.map(r=>r.status).sort()).toEqual([200,409]);
  expect(await prisma.goodsReceiptLine.findFirst({where:{goodsReceiptId:receipt.id}})).toMatchObject({balanceBefore:0,balanceAfter:970});
  const rest=(await submit({lines:[{invoiceLineId:line.id,physicallyReceivedQty:20,damagedQty:0,rejectedQty:1}]}).expect(201)).body;
  await decide(rest.id).expect(200);
  expect((await admin.get("/api/dashboard/summary")).body.totalUnits).toBe(989);
  const csv=await admin.post(base).attach("file",Buffer.from("SKU,Quantity,Unit Cost\nLK-20,5,1000"),"lines.csv").expect(201);
  expect(csv.body.lines[0].matchClass).toBe("EXACT");
});
async function withPhoto(sheet:Buffer,row:number){
  const archive=XLSX.CFB.read(sheet,{type:"buffer"});
  function add(path:string,value:string|Buffer) {
    XLSX.CFB.utils.cfb_add(archive,"xl/"+path,Buffer.from(value));
  }
  add("worksheets/_rels/sheet1.xml.rels",'<Relationships><Relationship Id="pic" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="/xl/drawings/drawing1.xml"/></Relationships>');
  add("drawings/drawing1.xml",'<xdr:wsDr><xdr:oneCellAnchor><xdr:from><xdr:col>14</xdr:col><xdr:row>'+row+'</xdr:row></xdr:from><xdr:pic><a:blip r:embed="photo"/></xdr:pic></xdr:oneCellAnchor></xdr:wsDr>');
  add("drawings/_rels/drawing1.xml.rels",'<Relationships><Relationship Id="photo" Target="../media/photo.png"/></Relationships>');
  add("media/photo.png",await sharp({create:{width:40,height:40,channels:3,background:"green"}}).png().toBuffer());
  return XLSX.CFB.write(archive,{type:"buffer",fileType:"zip"}) as Buffer;
}
it("stages Excel photos by exact row and waits for rights confirmation",async()=>{
  const admin=await loginWith(rights,"owner@example.test","Admin");
  const bytes=await withPhoto(template("catalogue"),3);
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
it("saves purchase rates separately and only applies explicitly authorised selling prices on approval",async()=>{
  const {admin,main}=await setup();
  const limited = await loginWith(["purchases.manage","catalogue.manage","stock.manage"],"purchase@example.test");
  const supplier=await prisma.supplier.create({data:{name:"Sellers"}});
  const base="/api/purchases/imports";
  const batch=(await admin.post(base).attach("file",Buffer.from("SKU,Quantity,Rate\nLK-20,2,938.50"),"rate.csv").expect(201)).body;
  const row=batch.lines[0], url=base+"/"+batch.id;
  const variant=()=>prisma.productVariant.findUniqueOrThrow({where:{id:row.variantId}});
  const initial=(await variant()).listPrice?.toString();
  await limited.patch("/api/variants/"+row.variantId).send({listPrice:"5"}).expect(403);
  expect(row.unitCost).toBe("938.5");
  const patch={...row,sellingPrice:"1520.50"};
  await limited.patch(url+"/lines/"+row.id).send(patch).expect(403);
  await admin.patch(url+"/lines/"+row.id).send({...patch,sellingPrice:"-1"}).expect(400);
  await admin.patch(url+"/lines/"+row.id).send(patch).expect(200);
  await admin.patch(url).send({supplierId:supplier.id,invoiceNumber:"R1",destinationGodownId:main.id}).expect(200);
  expect((await variant()).listPrice?.toString()).toBe(initial);
  await limited.post(url+"/approve").expect(403);
  const invoice=(await admin.post(url+"/approve").expect(201)).body;
  expect(invoice.lines[0].unitCost).toBe("938.5");
  expect((await variant()).listPrice?.toString()).toBe("1520.5");
  const manual={supplierId:supplier.id,invoiceNumber:"R2",destinationGodownId:main.id,lines:[{variantId:row.variantId,invoiceQuantity:5,unitCost:"900",sellingPrice:"1620"}]};
  await limited.post("/api/purchases/invoices").send(manual).expect(403);
  await admin.post("/api/purchases/invoices").send(manual).expect(201);
  await admin.post("/api/purchases/invoices").send({...manual,invoiceNumber:"R3",lines:[{...manual.lines[0],sellingPrice:undefined}]}).expect(201);
  expect((await variant()).listPrice?.toString()).toBe("1620");
  expect(await prisma.stockMovement.count()).toBe(0);
});

it("generates missing catalogue SKUs and fills an Excel count sheet with real codes", async()=>{
  const {admin,main}=await setup();
  const path="/api/catalogue-imports";
  const data="Brand,Category,Product Name,SKU,Colour\nRiverwood,Chairs,Shell,,Red\nRiverwood,Chairs,Shell,CUSTOM-B,Blue";
  const batch=(await admin.post(path).attach("file",Buffer.from(data),"shell.csv").expect(201)).body;
  const save=()=>admin.post(path+"/"+batch.id+"/finalize").send({approveAll:true}).expect(200);
  await save();
  await save();
  const shell=await prisma.product.findFirstOrThrow({where:{name:"Shell"},include:{variants:true}});
  const code="SS-"+shell.id+"-1";
  expect(shell.variants.map(v=>v.sku).sort()).toEqual(["CUSTOM-B",code]);
  expect(await prisma.stockLevel.count()).toBe(0);
  const stock="/api/stock/imports";
  const staff=await loginWith(["catalogue.view","stock.view"],"staff@example.test");
  await staff.get(stock+"/template?prefill=1").expect(403);
  const file=await admin.get(stock+"/template?prefill=1").buffer(true).parse((res,done)=>{
    const chunks:Buffer[]=[];
    res.on("data",chunk=>chunks.push(Buffer.from(chunk)));
    res.on("end",()=>done(null,Buffer.concat(chunks)));
  }).expect(200);
  const book=XLSX.read(file.body,{type:"buffer"});
  const sheet=book.Sheets.Stock!;
  const rows=XLSX.utils.sheet_to_json<string[]>(sheet,{header:1});
  const index=rows.findIndex(r=>r[0]===code);
  expect(index).toBeGreaterThan(0);
  expect(rows[index]?.slice(2,4)).toEqual(["Shell","Riverwood"]);
  const send=()=>admin.post(stock+"/preview").field("godownId",main.id).field("mode","OPENING")
    .attach("file",XLSX.write(book,{type:"buffer",bookType:"xlsx"}) as Buffer,"counts.xlsx");
  await send().expect(400);
  sheet["B"+(index+1)]={t:"n",v:6};
  const preview=(await send().expect(200)).body;
  expect(preview.rows).toMatchObject([{sku:code,quantity:6,current:0,result:6}]);
  expect(await prisma.stockMovement.count()).toBe(0);
  await admin.post(stock+"/"+preview.id+"/approve").expect(200);
  expect(await prisma.stockLevel.findMany()).toMatchObject([{godownId:main.id,quantity:6}]);
  sheet["A"+(index+1)]={t:"s",v:"CUSTOM-B"};
  expect((await send().expect(200)).body.id).toBeNull();
});

it("accepts invoice descriptions without an SKU and requires review before a new model gets a code",async()=>{
  const {admin,main}=await setup();
  const manager=await loginWith(["stock.request","stock.view"],"counter@example.test");
  const user=await prisma.user.findUniqueOrThrow({where:{email:"counter@example.test"}});
  await prisma.godownAssignment.create({data:{userId:user.id,godownId:main.id}});
  const supplier=await prisma.supplier.create({data:{name:"Woodcraft"}});
  const base="/api/purchases/imports";
  const upload=(data:string)=>admin.post(base).attach("file",Buffer.from(data),"delivery.csv");
  await upload("SKU,Description,Quantity\n,,2").expect(400);
  const suggestions=(await upload("Description,Quantity\nLK-20,1\nDining Chair,3").expect(201)).body;
  expect(suggestions.lines).toEqual(expect.arrayContaining([
    expect.objectContaining({description:"LK-20",matchClass:"POSSIBLE"}),
    expect.objectContaining({description:"Dining Chair",matchClass:"UNMATCHED"}),
  ]));
  const batch=(await upload("Description,Quantity,Rate\nHaven Desk,3,450.50").expect(201)).body;
  const url=base+"/"+batch.id;
  const row=batch.lines[0];
  expect(row.supplierProductCode).toBeNull();
  await admin.patch(url).send({supplierId:supplier.id,invoiceNumber:"H-15",destinationGodownId:main.id}).expect(200);
  await admin.post(url+"/approve").expect(400);
  await admin.patch(url+"/lines/"+row.id).send({...row,newModel:{name:"Haven Desk",brand:"Woodcraft"},sellingPrice:"765"}).expect(200);
  const invoice=(await admin.post(url+"/approve").expect(201)).body;
  expect(await prisma.product.findFirst({where:{name:"Haven Desk"}})).toBeNull();
  const receipt=(await manager.post("/api/purchases/invoices/"+invoice.id+"/receipts").send({godownId:main.id,
    lines:[{invoiceLineId:invoice.lines[0].id,physicallyReceivedQty:3,damagedQty:1,rejectedQty:0}]}).expect(201)).body;
  await admin.post("/api/purchases/receipts/"+receipt.id+"/decision").send({decision:"APPROVE"}).expect(200);
  const variant=await prisma.productVariant.findFirstOrThrow({where:{product:{name:"Haven Desk"}},include:{cost:true,stockLevels:true}});
  expect(variant.sku).toBe("SS-"+variant.productId+"-1");
  expect(variant.cost?.purchasePrice.toString()).toBe("450.5");
  expect(variant.listPrice?.toString()).toBe("765");
  expect(variant.stockLevels[0]?.quantity).toBe(2);

  // A later manufacturer sheet has a category, a model code and two colours for this bill.
  const history=await prisma.stockMovement.findMany();
  const book=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([
    ["Brand","Category","Product","Model code","Colour","Colour code","SKU","Description","Material","List price"],
    ["Woodcraft","Desks","HAVEN DESK","HV-11","Oak","08","HV-O","Study desk","Wood","999"],
    ["Woodcraft","Desks","HAVEN DESK","HV-11","Blue","09","HV-B","Study desk","Wood","999"],
  ]),"Catalogue");
  const bytes=await withPhoto(XLSX.write(book,{type:"buffer",bookType:"xlsx"}),1);
  const catalogue=(await admin.post("/api/catalogue-imports").attach("file",bytes,"desk.xlsx").expect(201)).body;
  const root="/api/catalogue-imports/"+catalogue.id;
  const line=root+"/rows/"+catalogue.rows[0].id;
  const finish=()=>admin.post(root+"/finalize").send({approveAll:true});
  expect(catalogue.rows[0]).toMatchObject({error:null,matchInfo:{productId:variant.productId,onInvoice:true,
    requiresReview:true,assignment:{sku:variant.sku,choices:[0,1]}}});
  expect((await finish().expect(200)).body.imported).toBe(0);
  const changes={decision:"UPDATE",overwrite:["modelCode","category","description","specifications"]};
  await manager.patch(line).send({...changes,assignOption:0}).expect(403);
  await admin.patch(line).send(changes).expect(400);
  await admin.patch(line).send({...changes,assignOption:2}).expect(400);
  const unlabelled=await admin.patch(line).send({...changes,assignOption:-1}).expect(200);
  expect(unlabelled.body.matchInfo).toMatchObject({newVariants:2,assignOption:-1,variantChanges:[]});
  await admin.patch(line).send({...changes,assignOption:0}).expect(200);
  expect((await prisma.productVariant.findUniqueOrThrow({where:{id:variant.id}})).colour).toBeNull();
  expect((await finish().expect(200)).body).toMatchObject({imported:1,newVariants:1});
  expect((await finish().expect(200)).body.imported).toBe(0);
  const desk=await prisma.product.findUniqueOrThrow({where:{id:variant.productId},
    include:{category:true,variants:{include:{cost:true,stockLevels:true},orderBy:{id:"asc"}}}});
  expect(desk).toMatchObject({name:"Haven Desk",category:{name:"Desks"},modelCode:"HV-11",description:"Study desk",
    specifications:[{label:"Material",value:"Wood"}],
    variants:[{id:variant.id,sku:variant.sku,colour:"Oak",colourCode:"08",stockLevels:[{quantity:2}]},
      {sku:"HV-B",colour:"Blue",stockLevels:[]}]});
  expect(desk.variants[0]!.listPrice?.toString()).toBe("765");
  expect(desk.variants[0]!.cost?.purchasePrice.toString()).toBe("450.5");
  expect(await prisma.stockMovement.findMany()).toEqual(history);
  expect(await prisma.purchaseInvoiceLine.findUniqueOrThrow({where:{id:invoice.lines[0].id}})).toMatchObject({variantId:variant.id});
  const photo=(await admin.get(root).expect(200)).body.images[0];
  expect(photo).toMatchObject({proposedProductId:desk.id,reviewStatus:"PENDING"});
  expect(await prisma.productImage.count({where:{productId:desk.id}})).toBe(0);
  await admin.patch(root+"/images/"+photo.id).send({decision:"APPROVE",rightsStatus:"VERIFIED"}).expect(201);
  expect((await admin.get("/api/products/"+desk.id).expect(200)).body.images).toHaveLength(1);
  const stock=(await admin.get("/api/stock/summary?search=HV-11").expect(200)).body;
  expect(stock).toMatchObject({productCount:1,variantCount:2,totalUnits:2});

  // A subsequent CSV can add information without changing the supplier or guessing a different SKU.
  const next=(await admin.post("/api/catalogue-imports").attach("file",Buffer.from(
    "Brand,Product,Category,Model Code,Colour,Colour Code,SKU,Series\nWoodcraft,Haven Desk,Desks,HV-11,Oak,08,HV-O,Haven"),"later.csv").expect(201)).body;
  expect(next.rows[0]).toMatchObject({error:null,matchInfo:{productId:desk.id,newVariants:0,requiresReview:true}});
  const nextRoot="/api/catalogue-imports/"+next.id;
  await admin.patch(nextRoot+"/rows/"+next.rows[0].id).send({decision:"UPDATE",overwrite:["series"]}).expect(200);
  await prisma.product.update({where:{id:desk.id},data:{series:"Changed manually"}});
  await admin.post(nextRoot+"/finalize").send({approveAll:true}).expect(409);
  expect((await prisma.product.findUniqueOrThrow({where:{id:desk.id}})).series).toBe("Changed manually");
});

it("previews an explicit match for different names and rejects cross-brand links",async()=>{
  const {admin}=await setup();
  const target=await prisma.product.findFirstOrThrow({where:{modelCode:"LK-20"},include:{brand:true}});
  const stage=async(brand:string)=> (await admin.post("/api/catalogue-imports").attach("file",Buffer.from(
    "Brand,Product,Category,Description\n"+brand+",Long chair,Seats,A new description"),"brand.csv").expect(201)).body;
  const choose={decision:"UPDATE",targetProductId:target.id,previewOnly:true};
  const path=(batch:{id:number;rows:{id:number}[]})=>"/api/catalogue-imports/"+batch.id+"/rows/"+batch.rows[0]!.id;
  await admin.patch(path(await stage("Other company"))).send(choose).expect(400);
  const same=await stage(target.brand.name);
  const review=await admin.patch(path(same)).send(choose).expect(200);
  expect(review.body).toMatchObject({status:"PENDING",matchInfo:{productId:target.id,requiresReview:true}});
  await admin.patch(path(same)).send({...choose,previewOnly:false,overwrite:["name","description"]}).expect(200);
  await admin.post("/api/catalogue-imports/"+same.id+"/finalize").send({approveAll:true}).expect(200);
  expect(await prisma.product.findUniqueOrThrow({where:{id:target.id}})).toMatchObject({
    name:"Long chair",description:"A new description",modelCode:"LK-20",categoryId:target.categoryId});
  expect(await prisma.product.count()).toBe(2);
});

it("requires a choice for ambiguous names and never bypasses spreadsheet validation",async()=>{
  const admin=await loginWith(rights,"admin@example.test","Admin");
  const brand=await prisma.brand.create({data:{name:"Test Brand"}});
  const category=await prisma.category.create({data:{name:"Seats"}});
  const seats=await Promise.all(["A","B"].map(modelCode=>prisma.product.create({data:{
    name:"Chair",modelCode,brandId:brand.id,categoryId:category.id,variants:{create:{sku:"SEAT-"+modelCode}}
  }})));
  const stage=(price:string)=>admin.post("/api/catalogue-imports").attach("file",
    Buffer.from("Brand,Product,Category,Series,Price\nTest Brand,Chair,Seats,Home,"+price),"seats.csv").expect(201);
  const bad=(await stage("oops")).body;
  const input={targetProductId:seats[1]!.id,decision:"UPDATE",previewOnly:true};
  const path=(batch:{id:number;rows:{id:number}[]})=>"/api/catalogue-imports/"+batch.id+"/rows/"+batch.rows[0]!.id;
  await admin.patch(path(bad)).send(input).expect(400);
  const good=(await stage("")).body;
  expect(good.rows[0]).toMatchObject({status:"ERROR",matchInfo:{canLink:true}});
  const preview=await admin.patch(path(good)).send(input).expect(200);
  expect(preview.body).toMatchObject({error:null,status:"PENDING",matchInfo:{productId:seats[1]!.id}});
  await admin.patch(path(good)).send({...input,previewOnly:false,overwrite:["series"]}).expect(200);
  await admin.post("/api/catalogue-imports/"+good.id+"/finalize").send({approveAll:true}).expect(200);
  expect(await prisma.product.findMany({orderBy:{modelCode:"asc"},select:{series:true}})).toEqual([{series:null},{series:"Home"}]);
});
