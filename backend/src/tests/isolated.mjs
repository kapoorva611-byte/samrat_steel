import pg from "pg";
import fs from "node:fs";
import dotenv from "dotenv";
import { randomUUID } from "node:crypto";
import { assertTestDatabaseUrl } from "./databaseSafety.ts";

export default async function setup() {
  const { DATABASE_URL } = dotenv.parse(fs.readFileSync(".env.test"));
  assertTestDatabaseUrl(DATABASE_URL);
  const schema = "test_" + randomUUID().replaceAll("-", "");
  const client = new pg.Client({connectionString:DATABASE_URL});
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("CREATE SCHEMA "+schema);
    await client.query("SET search_path TO "+schema);
    for (const dir of fs.readdirSync("prisma/migrations").filter(name=>/^\d/.test(name)).sort()) {
      await client.query(fs.readFileSync("prisma/migrations/"+dir+"/migration.sql","utf8"));
    }
    await client.query("COMMIT");
    process.env.SAMRAT_TEST_SCHEMA = schema;
  } catch (error) {
    await client.query("ROLLBACK");
    await client.end();
    throw error;
  }
  return async () => {
    try { await client.query("DROP SCHEMA "+schema+" CASCADE"); }
    finally { await client.end(); }
  };
}
