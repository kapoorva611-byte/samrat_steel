import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../../db.js";
import { AppError } from "../../errors.js";
import { validateBody } from "../../middleware/validate.js";
import { requirePermission } from "../../middleware/auth.js";

export const usersRouter = Router();
export const rolesRouter = Router();

const userSelect = {
  id: true,
  name: true,
  email: true,
  isActive: true,
  createdAt: true,
  role: { select: { id: true, name: true } },
} as const;

const createUserSchema = z.object({
  name: z.string().trim().min(1),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(10, "Password must be at least 10 characters"),
  roleId: z.number().int().positive(),
});

const updateUserSchema = z
  .object({
    isActive: z.boolean().optional(),
    roleId: z.number().int().positive().optional(),
  })
  .refine((data) => data.isActive !== undefined || data.roleId !== undefined, {
    message: "At least one field is required",
  });

usersRouter.get("/", requirePermission("users.manage"), async (_req, res) => {
  const users = await prisma.user.findMany({
    select: userSelect,
    orderBy: { name: "asc" },
  });
  res.json(users);
});

usersRouter.post(
  "/",
  requirePermission("users.manage"),
  validateBody(createUserSchema),
  async (req, res) => {
    const { name, email, password, roleId } = req.body;
    const passwordHash = await bcrypt.hash(password, 12);
    const user = await prisma.user.create({
      data: { name, email, passwordHash, roleId },
      select: userSelect,
    });
    res.status(201).json(user);
  },
);

usersRouter.patch(
  "/:id",
  requirePermission("users.manage"),
  validateBody(updateUserSchema),
  async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      throw new AppError("Invalid user id");
    }
    if (id === req.user!.id) {
      throw new AppError(
        "You cannot change your own role or deactivate yourself",
        409,
      );
    }
    const user = await prisma.user.update({
      where: { id },
      data: req.body,
      select: userSelect,
    });
    res.json(user);
  },
);

rolesRouter.get("/", requirePermission("users.manage"), async (_req, res) => {
  const roles = await prisma.role.findMany({ orderBy: { name: "asc" } });
  res.json(roles);
});
