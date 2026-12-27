import { logActivity } from "../../activity.js";
import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../../db.js";
import { AppError } from "../../errors.js";
import { validateBody } from "../../middleware/validate.js";
import { requirePermission } from "../../middleware/auth.js";
import { temporaryPasswordSchema } from "../../auth/password.js";

export const usersRouter = Router();
export const rolesRouter = Router();

const userSelect = {
  id: true,
  name: true,
  email: true,
  isActive: true,
  mustChangePassword: true,
  createdAt: true,
  role: { select: { id: true, name: true, permissions: true } },
  godownAssignments: { include: { godown: { select: { id: true, name: true } } }, orderBy: { godownId: "asc" as const } },
} as const;

function accountState(user: { isActive: boolean; role: { name: string }; godownAssignments: { godown: { name: string } }[] }) {
  return { active: user.isActive, role: user.role.name, locations: user.godownAssignments.map(g => g.godown.name) };
}

const createUserSchema = z.object({
  name: z.string().trim().min(1),
  email: z.string().trim().toLowerCase().email(),
  password: temporaryPasswordSchema,
  roleId: z.number().int().positive(),
  godownIds: z.array(z.number().int().positive()).max(100).optional(),
});

const updateUserSchema = z
  .object({
    isActive: z.boolean().optional(),
    roleId: z.number().int().positive().optional(),
    godownIds: z.array(z.number().int().positive()).max(100).refine((ids) => new Set(ids).size === ids.length, "Godowns must not be repeated").optional(),
  })
  .refine((data) => data.isActive !== undefined || data.roleId !== undefined || data.godownIds !== undefined, {
    message: "At least one field is required",
  });

const resetPasswordSchema = z.object({
  password: temporaryPasswordSchema,
});

async function validateGodownAssignments(roleId: number, godownIds: number[]) {
  if (godownIds.length === 0) return;
  const role = await prisma.role.findUnique({ where: { id: roleId }, select: { permissions: true } });
  if (!role) throw new AppError("Role not found", 404);
  if (role.permissions.includes("stock.manage") || !["stock.transfer", "stock.request", "returns.record", "sales.use"].some((permission) => role.permissions.includes(permission))) {
    throw new AppError("Only staff with location-scoped operational permissions can be assigned locations");
  }
  const active = await prisma.godown.findMany({ where: { id: { in: godownIds }, isActive: true }, select: { id: true } });
  if (active.length !== new Set(godownIds).size) throw new AppError("Choose existing active godowns");
}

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
    const { name, email, password, roleId, godownIds = [] } = req.body as z.infer<typeof createUserSchema>;
    await validateGodownAssignments(roleId, godownIds);
    const passwordHash = await bcrypt.hash(password, 12);
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: { name, email, passwordHash, roleId, mustChangePassword: true },
        select: { id: true },
      });
      if (godownIds.length > 0) {
        await tx.godownAssignment.createMany({
          data: [...new Set(godownIds)].map((godownId) => ({ userId: created.id, godownId, assignedById: req.user!.id })),
        });
      }
      const result = await tx.user.findUniqueOrThrow({ where: { id: created.id }, select: userSelect });
      await logActivity(tx, req.user!, {
        action: "ACCOUNT_CREATED", targetId: result.id, details: { name: result.name, after: accountState(result) },
      });
      return result;
    });
    res.status(201).json(user);
  },
);

usersRouter.post(
  "/:id/reset-password",
  requirePermission("users.manage"),
  validateBody(resetPasswordSchema),
  async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw new AppError("Invalid user id");
    if (id === req.user!.id) {
      throw new AppError("Use Change password for your own account", 409);
    }

    const passwordHash = await bcrypt.hash(req.body.password, 12);
    await prisma.$transaction(async tx => {
      const account = await tx.user.update({
        where: { id }, data: { passwordHash, mustChangePassword: true }, select: { name: true },
      });
      await logActivity(tx, req.user!, { action: "PASSWORD_RESET", targetId: id, details: account });
    });

    res.json({ ok: true });
  },
);

usersRouter.patch(
  "/:id",
  requirePermission("users.manage"),
  validateBody(updateUserSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof updateUserSchema>;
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
    const current = await prisma.user.findUnique({ where: { id }, include: { role: true } });
    if (!current) throw new AppError("User not found", 404);
    const targetRoleId = body.roleId ?? current.roleId;
    if (body.godownIds !== undefined) await validateGodownAssignments(targetRoleId, body.godownIds);
    const targetRole = body.roleId !== undefined
      ? await prisma.role.findUnique({ where: { id: targetRoleId }, select: { permissions: true } })
      : current.role;
    if (!targetRole) throw new AppError("Role not found", 404);

    const user = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${id} FOR UPDATE`;
      const before = await tx.user.findUniqueOrThrow({ where: { id }, select: userSelect });
      if (before.role.id !== current.roleId) throw new AppError("Role changed. Please reload.", 409);
      const updated = await tx.user.update({
        where: { id },
        data: {
          ...(body.isActive !== undefined && { isActive: body.isActive }),
          ...(body.roleId !== undefined && { roleId: body.roleId }),
        },
        select: { id: true },
      });
      if (body.godownIds !== undefined) {
        await tx.godownAssignment.deleteMany({ where: { userId: id } });
        if (body.godownIds.length > 0) {
          await tx.godownAssignment.createMany({
            data: [...new Set(body.godownIds)].map((godownId) => ({ userId: id, godownId, assignedById: req.user!.id })),
          });
        }
      } else if (body.roleId !== undefined && (targetRole.permissions.includes("stock.manage") || !["stock.transfer", "stock.request", "returns.record", "sales.use"].some((permission) => targetRole.permissions.includes(permission)))) {
        await tx.godownAssignment.deleteMany({ where: { userId: id } });
      }
      const result = await tx.user.findUniqueOrThrow({ where: { id: updated.id }, select: userSelect });
      await logActivity(tx, req.user!, {
        action: "ACCOUNT_UPDATED", targetId: id,
        details: { name: result.name, before: accountState(before), after: accountState(result) },
      });
      return result;
    });
    res.json(user);
  },
);

rolesRouter.get("/", requirePermission("users.manage"), async (_req, res) => {
  const roles = await prisma.role.findMany({ orderBy: { name: "asc" } });
  res.json(roles);
});
