import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../db.js";
import { AppError } from "../../errors.js";
import { requirePermission } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { visibleGodownIds } from "./godownAccess.js";

export const godownsRouter = Router();

const createSchema = z.object({
  name: z.string().trim().min(1, "Godown name is required").max(80),
  type: z.enum(["GODOWN", "SHOWROOM"]).default("GODOWN"),
  address: z.string().trim().max(200).optional(),
});

const updateSchema = z.object({
  name: z.string().trim().min(1, "Godown name is required").max(80).optional(),
  type: z.enum(["GODOWN", "SHOWROOM"]).optional(),
  address: z.string().trim().max(200).nullable().optional(),
  isActive: z.boolean().optional(),
});

async function assertNameFree(name: string, exceptId?: number) {
  const clash = await prisma.godown.findFirst({
    where: {
      name: { equals: name, mode: "insensitive" },
      ...(exceptId !== undefined ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (clash) throw new AppError("A godown with this name already exists", 409);
}

function parseId(value: string | string[] | undefined) {
  const id = Number(Array.isArray(value) ? value[0] : value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new AppError("Invalid godown id");
  return id;
}

// List all godowns for stock and movement dropdowns.
godownsRouter.get("/", requirePermission("stock.view"), async (req, res) => {
  const allowed = await visibleGodownIds(req.user!);
  const godowns = await prisma.godown.findMany({
    where: allowed === null ? {} : { id: { in: allowed } },
    orderBy: { name: "asc" },
  });
  res.json(godowns);
});

// A manager may choose a transfer destination by name, without viewing its stock.
godownsRouter.get("/destinations", requirePermission("stock.transfer"), async (_req, res) => {
  const godowns = await prisma.godown.findMany({
    where: { isActive: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
  res.json(godowns);
});

// Overview with stock totals, for godown management.
godownsRouter.get("/overview", requirePermission("godowns.manage"), async (_req, res) => {
  const [godowns, totals] = await Promise.all([
    prisma.godown.findMany({ orderBy: [{ isActive: "desc" }, { name: "asc" }] }),
    prisma.stockLevel.groupBy({
      by: ["godownId"],
      where: { quantity: { gt: 0 } },
      _sum: { quantity: true },
      _count: { _all: true },
    }),
  ]);

  res.json(godowns.map((godown) => {
    const total = totals.find((entry) => entry.godownId === godown.id);
    return {
      ...godown,
      units: total?._sum.quantity ?? 0,
      variantCount: total?._count._all ?? 0,
    };
  }));
});

godownsRouter.post(
  "/",
  requirePermission("godowns.manage"),
  validateBody(createSchema),
  async (req, res) => {
    await assertNameFree(req.body.name);
    const godown = await prisma.godown.create({
      data: { name: req.body.name, type: req.body.type, address: req.body.address || null },
    });
    res.status(201).json(godown);
  },
);

godownsRouter.patch(
  "/:id",
  requirePermission("godowns.manage"),
  validateBody(updateSchema),
  async (req, res) => {
    const id = parseId(req.params.id);
    const { name, type, address, isActive } = req.body;
    if (Object.keys(req.body).length === 0) throw new AppError("Nothing to update");
    if (name !== undefined) await assertNameFree(name, id);

    if (isActive === false) {
      const [held, otherActive] = await Promise.all([
        prisma.stockLevel.aggregate({
          where: { godownId: id },
          _sum: { quantity: true },
        }),
        prisma.godown.count({ where: { isActive: true, id: { not: id } } }),
      ]);
      if ((held._sum.quantity ?? 0) > 0) {
        throw new AppError(
          "This godown still holds stock. Transfer it to another godown first.",
          409,
        );
      }
      if (otherActive === 0) {
        throw new AppError("At least one godown must stay active", 409);
      }
    }

    const godown = await prisma.godown.update({
      where: { id },
      data: {
        ...(name !== undefined ? { name } : {}),
        ...(type !== undefined ? { type } : {}),
        ...(address !== undefined ? { address: address || null } : {}),
        ...(isActive !== undefined ? { isActive } : {}),
      },
    });
    res.json(godown);
  },
);

godownsRouter.delete(
  "/:id",
  requirePermission("godowns.manage"),
  async (req, res) => {
    const id = parseId(req.params.id);
    const history =
      (await prisma.stockLevel.count({ where: { godownId: id } })) +
      (await prisma.stockMovement.count({ where: { godownId: id } }));
    if (history > 0) {
      throw new AppError(
        "This godown has stock history, so it cannot be deleted. Deactivate it instead.",
        409,
      );
    }

    await prisma.godown.delete({ where: { id } });
    res.status(204).send();
  },
);
