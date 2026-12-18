import { Router } from "express";
import { prisma } from "../../db.js";

export const godownsRouter = Router();

// GET /api/godowns -> list all godowns
godownsRouter.get("/", async (_req, res) => {
  const godowns = await prisma.godown.findMany({
    orderBy: { name: "asc" },
  });
  res.json(godowns);
});

// POST /api/godowns -> create a godown
godownsRouter.post("/", async (req, res) => {
  const name = String(req.body.name ?? "").trim();
  const address = req.body.address ? String(req.body.address).trim() : undefined;

  if (name === "") {
    return res.status(400).json({ error: "Godown name is required" });
  }

  try {
    const godown = await prisma.godown.create({
      data: { name, ...(address ? { address } : {}) },
    });
    res.status(201).json(godown);
  } catch (err: any) {
    if (err.code === "P2002") {
      return res.status(409).json({ error: "This godown already exists" });
    }
    throw err;
  }
});
