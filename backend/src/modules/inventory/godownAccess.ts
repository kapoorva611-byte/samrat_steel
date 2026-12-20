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

// Admins see all locations; every other stock viewer is limited to their
// assignments, including read-only staff without request/transfer permissions.
export async function visibleGodownIds(user: AccessUser): Promise<number[] | null> {
  if (isStockAdmin(user)) return null;
  return assignedGodownIds(user.id);
}

export async function assertAssignedGodown(user: AccessUser, godownId: number) {
  if (isStockAdmin(user)) return;
  const assignment = await prisma.godownAssignment.findUnique({
    where: { userId_godownId: { userId: user.id, godownId }, godown: { isActive: true } },
    select: { godownId: true },
  });
  if (!assignment) throw new AppError("You are not assigned to this godown", 403);
}
