import "dotenv/config";
import bcrypt from "bcryptjs";
import { prisma } from "../db.js";
import { PERMISSIONS } from "../auth/permissions.js";
import { INITIAL_PASSWORD_LENGTH } from "../auth/password.js";

const BILLING_STAFF_PERMISSIONS = ["catalogue.view", "stock.view", "sales.use", "returns.record"];
const GODOWN_MANAGER_PERMISSIONS = [...BILLING_STAFF_PERMISSIONS, "stock.request", "stock.transfer"];

async function main() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;

  if (!email || !password || password.length < INITIAL_PASSWORD_LENGTH) {
    throw new Error(
      `Set ADMIN_EMAIL and an ADMIN_PASSWORD of ${INITIAL_PASSWORD_LENGTH}+ characters in .env`,
    );
  }

  const adminRole = await prisma.role.upsert({
    where: { name: "Admin" },
    update: { permissions: [...PERMISSIONS] },
    create: { name: "Admin", permissions: [...PERMISSIONS] },
  });

  await prisma.role.upsert({
    where: { name: "Billing Staff" },
    update: { permissions: BILLING_STAFF_PERMISSIONS },
    create: {
      name: "Billing Staff",
      permissions: BILLING_STAFF_PERMISSIONS,
    },
  });

  await prisma.role.upsert({
    where: { name: "Godown Manager" },
    update: { permissions: GODOWN_MANAGER_PERMISSIONS },
    create: {
      name: "Godown Manager",
      permissions: GODOWN_MANAGER_PERMISSIONS,
    },
  });

  const passwordHash = await bcrypt.hash(password, 12);

  await prisma.user.upsert({
    where: { email },
    update: {},
    create: { name: "Admin", email, passwordHash, roleId: adminRole.id },
  });

  console.log("Seed complete. Admin:", email);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
