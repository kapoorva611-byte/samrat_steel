import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { app } from "../app.js";
import { prisma } from "../db.js";
import { resetDb } from "./helpers.js";

beforeEach(async () => {
  await resetDb();
  const role = await prisma.role.create({
    data: { name: "Billing Staff", permissions: ["catalogue.view", "stock.view"] },
  });
  await prisma.user.create({
    data: {
      name: "Staff",
      email: "staff@example.com",
      passwordHash: await bcrypt.hash("staff-password-123", 4),
      roleId: role.id,
    },
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("access control", () => {
  it("blocks anonymous requests", async () => {
    await request(app).get("/api/stock/levels").expect(401);
  });

  it("lets staff view stock but not transfer it", async () => {
    const agent = request.agent(app);

    await agent
      .post("/api/auth/login")
      .send({ email: "staff@example.com", password: "staff-password-123" })
      .expect(200);

    await agent.get("/api/stock/levels").expect(200);
    await agent
      .post("/api/stock/transfers")
      .send({ variantId: 1, fromGodownId: 1, toGodownId: 2, quantity: 1 })
      .expect(403);
    await agent.get("/api/users").expect(403);
  });

  it("blocks everything except a password change while one is pending", async () => {
    await prisma.user.update({
      where: { email: "staff@example.com" },
      data: { mustChangePassword: true },
    });

    const agent = request.agent(app);
    await agent
      .post("/api/auth/login")
      .send({ email: "staff@example.com", password: "staff-password-123" })
      .expect(200);

    await agent.get("/api/stock/levels").expect(403);

    const me = await agent.get("/api/auth/me").expect(200);
    expect(me.body.mustChangePassword).toBe(true);

    await agent
      .post("/api/auth/change-password")
      .send({
        currentPassword: "staff-password-123",
        newPassword: "a-brand-new-password",
      })
      .expect(200);

    await agent.get("/api/stock/levels").expect(200);
  });
});
