export function assertTestDatabaseUrl(databaseUrl = process.env.DATABASE_URL) {
  if (!databaseUrl) {
    throw new Error("Refusing test database operation: DATABASE_URL is missing");
  }

  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error("Refusing test database operation: DATABASE_URL is invalid");
  }

  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.pathname !== "/samrat_steel_test"
  ) {
    throw new Error(
      "Refusing test database operation: only local samrat_steel_test is allowed",
    );
  }
}
