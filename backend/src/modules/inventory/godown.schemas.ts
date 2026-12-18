import { z } from "zod";

export const godownSchema = z.object({
  name: z.string().trim().min(1, "Godown name is required"),
  address: z.string().trim().optional(),
});
