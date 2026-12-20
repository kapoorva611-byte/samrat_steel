import { AppError } from "../../errors.js";
import { prisma } from "../../db.js";

type AccessUser = { id: number; permissions: string[] };

export function isStockAdmin(user: AccessUser) {
  return user.permissions.includes("stock.manage");
}

export async function assignedGodownIds(userId: number) {
  const assignments = await prisma.godownAssignment.findMany({
    where: { userId, godown: { isActive: true } },
    select: { godownId: true },
  });
  return assignments.map((assignment) => assignment.godownId);
}

// Managers see only their assignments. General stock viewers retain the existing
// company-wide read access; admins also retain access to inactive godowns.
export async function visibleGodownIds(user: AccessUser): Promise<number[] | null> {
  if (isStockAdmin(user)) return null;
  if (user.permissions.includes("stock.transfer") || user.permissions.includes("stock.request")) {
    return assignedGodownIds(user.id);
  }
  return null;
}

export async function assertAssignedGodown(user: AccessUser, godownId: number) {
  if (isStockAdmin(user)) return;
  const assignment = await prisma.godownAssignment.findUnique({
    where: { userId_godownId: { userId: user.id, godownId }, godown: { isActive: true } },
    select: { godownId: true },
  });
  if (!assignment) throw new AppError("You are not assigned to this godown", 403);
}
