import "dotenv/config";
import { randomInt } from "node:crypto";
import bcrypt from "bcryptjs";
import { prisma } from "../db.js";

const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";

async function main() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to reset a password in production");
  }
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is not set");
  const url = new URL(databaseUrl);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    throw new Error("This recovery script only works with a local database");
  }

  const email = process.argv[2]?.trim().toLowerCase();
  if (!email) {
    throw new Error("Usage: npm run reset-password -- someone@example.com");
  }

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) throw new Error("No user found with that email");

  const temporary = Array.from(
    { length: 14 },
    () => alphabet[randomInt(alphabet.length)],
  ).join("");

  await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash: await bcrypt.hash(temporary, 12),
      mustChangePassword: true,
    },
  });

  console.log(`Temporary password for ${email}: ${temporary}`);
  console.log("They will be asked to choose a new password at the next login.");
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
