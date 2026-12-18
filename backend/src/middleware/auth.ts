import type { NextFunction, Request, Response } from "express";
import { prisma } from "../db.js";
import { verifyToken } from "../auth/jwt.js";
import type { Permission } from "../auth/permissions.js";

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const token = req.cookies?.token;
  const userId = token ? verifyToken(token) : null;

  if (!userId) {
    return res.status(401).json({ error: "Please log in" });
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { role: true },
  });

  if (!user || !user.isActive) {
    return res.status(401).json({ error: "Please log in" });
  }

  req.user = { id: user.id, name: user.name, permissions: user.role.permissions };
  next();
}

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
