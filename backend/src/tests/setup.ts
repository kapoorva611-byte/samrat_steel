import dotenv from "dotenv";
import os from "node:os";
import path from "node:path";
import { assertTestDatabaseUrl } from "./databaseSafety.js";

dotenv.config({ path: ".env.test", override: true });
assertTestDatabaseUrl();

// Test clients use only the disposable schema provisioned for this run.
import { vi } from "vitest";
vi.mock("../db.js", async () => {
  const { PrismaPg } = await import("@prisma/adapter-pg");
  const { PrismaClient } = await import("../generated/prisma/client.js");
  const schema = process.env.SAMRAT_TEST_SCHEMA;
  if (!schema || !/^test_[a-f0-9]{32}$/.test(schema)) throw new Error("Missing isolated test schema");
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL!, options: "-c search_path="+schema }, {schema});
  return { prisma: new PrismaClient({adapter}) };
});
process.env.OBJECT_STORAGE_ENDPOINT = "";
process.env.OBJECT_STORAGE_BUCKET = "";
process.env.UPLOAD_DIR = path.join(os.tmpdir(), "samrat-"+process.env.SAMRAT_TEST_SCHEMA);
