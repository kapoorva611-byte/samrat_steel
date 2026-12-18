import jwt from "jsonwebtoken";

const secret = process.env.JWT_SECRET;
if (!secret || secret.length < 32) {
  throw new Error("JWT_SECRET must be set in .env and be at least 32 characters");
}

const jwtSecret = secret!;

export function signToken(userId: number) {
  return jwt.sign({ sub: String(userId) }, jwtSecret, { expiresIn: "8h" });
}

export function verifyToken(token: string): number | null {
  try {
    const payload = jwt.verify(token, jwtSecret);
    if (typeof payload === "string" || typeof payload.sub !== "string") {
      return null;
    }
    const userId = Number(payload.sub);
    return Number.isSafeInteger(userId) && userId > 0 ? userId : null;
  } catch {
    return null;
  }
}
