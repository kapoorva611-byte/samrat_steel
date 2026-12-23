import type { NextFunction, Request, Response } from "express";
import { AppError } from "../errors.js";

export function errorHandler(
  err: any,
  _req: Request,
  res: Response,
  _next: NextFunction,
) {
  if (err?.name === "MulterError") {
    const messages: Record<string, string> = {
      LIMIT_FILE_SIZE: "That photo is too large (12 MB maximum each)",
      LIMIT_FILE_COUNT: "Too many photos at once (6 maximum per upload)",
      LIMIT_UNEXPECTED_FILE: "Unexpected file in the upload",
    };
    return res.status(400).json({ error: messages[err.code] ?? "The upload failed" });
  }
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

  if (err?.type === "entity.too.large") {
    return res.status(413).json({ error: "Request too large. Try fewer items at once." });
  }
  // Raw database and upload errors may include customer data or connection details.
  console.error("Request failed", _req.method, _req.route?.path, /^P\d{4}$/.test(err?.code) ? err.code : "unexpected");
  return res.status(500).json({ error: "Something went wrong on the server" });
}
