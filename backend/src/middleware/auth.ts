import type { NextFunction, Request, Response } from "express";
import { prisma } from "../db.js";
import { verifyToken } from "../auth/jwt.js";
import type { Permission } from "../auth/permissions.js";

function authenticate(allowPendingPasswordChange: boolean) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const token = req.cookies?.token;
    const userId = token ? verifyToken(token) : null;

    if (!userId) {
      return res.status(401).json({ error: "Please log in" });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, isActive: true, mustChangePassword: true,
        role: { select: { name: true, permissions: true } } },
    });

    if (!user || !user.isActive) {
      return res.status(401).json({ error: "Please log in" });
    }

    if (user.mustChangePassword && !allowPendingPasswordChange) {
      return res.status(403).json({
        error: "You must choose a new password before continuing",
        code: "PASSWORD_CHANGE_REQUIRED",
      });
    }

    req.user = {
      id: user.id,
      name: user.name,
      role: user.role.name,
      permissions: user.role.permissions,
      mustChangePassword: user.mustChangePassword,
    };
    next();
  };
}

export function canSetPrices(user: NonNullable<Express.Request["user"]>) {
  return user.role === "Admin" && user.permissions.includes("catalogue.manage");
}

export const requireAuth = authenticate(false);
export const requireAuthAllowingPasswordChange = authenticate(true);

export function requirePermission(permission: Permission) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: "Please log in" });
    }
    if (!req.user.permissions.includes(permission)) {
      return res
        .status(403)
        .json({ error: "You do not have permission to do this" });
    }
    next();
  };
}

export function requireAnyPermission(...permissions: Permission[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: "Please log in" });
    }
    if (!permissions.some((permission) => req.user!.permissions.includes(permission))) {
      return res.status(403).json({ error: "You do not have permission to do this" });
    }
    next();
  };
}
