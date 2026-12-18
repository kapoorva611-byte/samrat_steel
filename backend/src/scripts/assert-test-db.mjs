import dotenv from "dotenv";

dotenv.config({ path: ".env.test", override: true });

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("Refusing test database operation: DATABASE_URL is missing");
}

const url = new URL(databaseUrl);
if (
  !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
  url.pathname !== "/samrat_steel_test"
) {
  throw new Error(
    "Refusing test database operation: only local samrat_steel_test is allowed",
  );
}

console.log("Verified the local samrat_steel_test database target.");
