import "dotenv/config";
import { createInterface } from "node:readline/promises";
import { prisma } from "../db.js";
import { removeImage } from "../storage/imageStorage.js";

async function main() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to run in production");
  }
  if (process.env.ALLOW_DEMO_RESET !== "true") {
    throw new Error("Set ALLOW_DEMO_RESET=true in your .env file to allow this");
  }
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not set");
  }

  const databaseUrl = new URL(process.env.DATABASE_URL);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(databaseUrl.hostname)) {
    throw new Error("Refusing to reset a non-local database");
  }
  const dbName = decodeURIComponent(databaseUrl.pathname.slice(1));
  if (!dbName) {
    throw new Error("Could not determine the database name from DATABASE_URL");
  }

  const everything = process.argv.includes("--all");
  console.log(`Database: ${dbName}`);
  console.log(
    everything
      ? "This deletes ALL products, variants, photos, costs, stock, movements, requests, transfers, brands, categories and godowns."
      : "This deletes all products, variants, photos, costs, stock levels, movements, requests and transfers.",
  );
  console.log("Users and roles are kept.");

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let answer: string;
  try {
    answer = await rl.question(`Type the database name (${dbName}) to continue: `);
  } finally {
    rl.close();
  }

  if (answer.trim() !== dbName) {
    console.log("Cancelled. Nothing was deleted.");
    return;
  }

  const tables = [
    "goods_receipt_lines",
    "goods_receipts",
    "purchase_invoice_lines",
    "purchase_invoices",
    "suppliers",
    "stock_transfer_receipts",
    "stock_transfers",
    "stock_requests",
    "stock_movements",
    "stock_levels",
    "product_images",
    "variant_costs",
    "product_variants",
    "products",
    ...(everything ? ["brands", "categories", "godowns"] : []),
  ];

  const photos = await prisma.productImage.findMany({ select: { fileKey: true } });

  // These identifiers are fixed strings; no user input enters the SQL statement.
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE ${tables.map((table) => `"${table}"`).join(", ")} RESTART IDENTITY CASCADE`,
  );
  await Promise.all(photos.map((photo) => removeImage(photo.fileKey)));
  console.log("Done.");
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
