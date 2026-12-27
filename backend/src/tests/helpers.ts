import { prisma } from "../db.js";
import { assertTestDatabaseUrl } from "./databaseSafety.js";

export async function resetDb() {
  assertTestDatabaseUrl();
  const [active] = await prisma.$queryRaw<{name:string}[]>`SELECT current_schema() AS name`;
  if (!active?.name || active.name !== process.env.SAMRAT_TEST_SCHEMA) throw new Error("Unexpected test schema");
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE "sales_counters","stock_imports","purchase_invoice_import_lines","purchase_invoice_imports","purchase_invoice_resolutions","supplier_product_mappings","goods_receipt_lines","goods_receipts","purchase_invoice_lines","purchase_invoices","suppliers","stock_transfer_receipts","stock_transfers","stock_requests","godown_assignments","stock_movements","product_images","stock_levels","variant_costs","product_variants","products","brands","categories","godowns","users","roles" RESTART IDENTITY CASCADE`,
  );
}

export async function createFixture() {
  const role = await prisma.role.create({
    data: { name: "Tester", permissions: ["stock.view"] },
  });
  const user = await prisma.user.create({
    data: {
      name: "Tester",
      email: "tester@example.com",
      passwordHash: "x",
      roleId: role.id,
    },
  });
  const brand = await prisma.brand.create({ data: { name: "Nilkamal" } });
  const category = await prisma.category.create({ data: { name: "Chairs" } });
  const product = await prisma.product.create({
    data: {
      name: "Chair 2001",
      brandId: brand.id,
      categoryId: category.id,
      variants: { create: [{ sku: "T-1", listPrice: "850.00" }] },
    },
    include: { variants: true },
  });
  const variant = product.variants[0];
  if (!variant) throw new Error("Fixture variant was not created");

  const main = await prisma.godown.create({ data: { name: "Main" } });
  const showroom = await prisma.godown.create({ data: { name: "Showroom" } });

  return {
    userId: user.id,
    variantId: variant.id,
    mainId: main.id,
    showroomId: showroom.id,
  };
}

export async function levelOf(variantId: number, godownId: number) {
  const row = await prisma.stockLevel.findUnique({
    where: { variantId_godownId: { variantId, godownId } },
  });
  return row?.quantity ?? 0;
}
