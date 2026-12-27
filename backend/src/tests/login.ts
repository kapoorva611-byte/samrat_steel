import request from "supertest";
import bcrypt from "bcryptjs";
import { app } from "../app.js";
import { prisma } from "../db.js";

export async function loginWith(permissions: string[], email = "tester@example.com", roleName?:string) {
  const role = await prisma.role.create({ data: { name: roleName ?? `Role ${email}`, permissions } });
  await prisma.user.create({
    data: { name: "Tester", email, passwordHash: await bcrypt.hash("password-123456", 4), roleId: role.id },
  });
  const agent = request.agent(app);
  await agent.post("/api/auth/login").send({ email, password: "password-123456" }).expect(200);
  return agent;
}
