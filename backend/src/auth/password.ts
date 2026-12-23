import { z } from "zod";

export const INITIAL_PASSWORD_LENGTH = 10;
export const temporaryPasswordSchema = z.string().min(
  INITIAL_PASSWORD_LENGTH,
  `Temporary password must be at least ${INITIAL_PASSWORD_LENGTH} characters`,
);
export const personalPasswordSchema = z.string().min(6, "New password must be at least 6 characters");
