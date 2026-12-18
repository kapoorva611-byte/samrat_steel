import type { NextFunction, Request, Response } from "express";
import { AppError } from "../errors.js";

export function errorHandler(
  err: any,
  _req: Request,
  res: Response,
  _next: NextFunction,
) {
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: err.message });
  }
  if (err?.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Request body is not valid JSON" });
  }
  if (err?.code === "P2002") {
    return res
      .status(409)
      .json({ error: "This record already exists (duplicate value)" });
  }
  if (err?.code === "P2003") {
    return res.status(400).json({ error: "A linked record does not exist" });
  }
  if (err?.code === "P2025") {
    return res.status(404).json({ error: "Record not found" });
  }

  console.error(err);
  return res.status(500).json({ error: "Something went wrong on the server" });
}
