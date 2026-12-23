import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../../db.js";
import { signToken } from "../../auth/jwt.js";
import { personalPasswordSchema } from "../../auth/password.js";
import { validateBody } from "../../middleware/validate.js";
import { requireAuthAllowingPasswordChange } from "../../middleware/auth.js";

export const authRouter = Router();

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
});
const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: personalPasswordSchema,
});

const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 12);

authRouter.post("/login", validateBody(loginSchema), async (req, res) => {
  const { email, password } = req.body;

  const user = await prisma.user.findUnique({ where: { email } });
  const passwordOk = await bcrypt.compare(
    password,
    user?.passwordHash ?? DUMMY_HASH,
  );

  if (!user || !user.isActive || !passwordOk) {
    return res.status(401).json({ error: "Invalid email or password" });
  }

  res.cookie("token", signToken(user.id), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 8 * 60 * 60 * 1000,
  });

  res.json({ id: user.id, name: user.name });
});

authRouter.post("/logout", (_req, res) => {
  res.clearCookie("token");
  res.json({ ok: true });
});

authRouter.get("/me", requireAuthAllowingPasswordChange, (req, res) => {
  res.json(req.user);
});

authRouter.post(
  "/change-password",
  requireAuthAllowingPasswordChange,
  validateBody(changePasswordSchema),
  async (req, res) => {
    const { currentPassword, newPassword } = req.body;

    if (currentPassword === newPassword) {
      return res
        .status(400)
        .json({ error: "The new password must be different from the current one" });
    }

    const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
    const ok =
      user && (await bcrypt.compare(currentPassword, user.passwordHash));

    if (!user || !ok) {
      return res.status(401).json({ error: "Current password is incorrect" });
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash: await bcrypt.hash(newPassword, 12),
        mustChangePassword: false,
      },
    });

    res.json({ ok: true });
  },
);
