import type { Prisma } from "./generated/prisma/client.js";

type Employee = NonNullable<Express.Request["user"]>;
type AccountState = { active: boolean; role: string; locations: string[] };
type Change =
  | {
      action: "ACCOUNT_CREATED" | "ACCOUNT_UPDATED";
      targetId: number;
      details: { name: string; before?: AccountState; after: AccountState };
    }
  | { action: "PASSWORD_RESET"; targetId: number; details: { name: string } }
  | { action: "SALES_SETTINGS"; targetId: number; details: { fields: string[] } }
  | {
      action: "CUSTOMER_CREATED" | "PRODUCT_ADDED";
      targetId: number;
      details: { name: string; location: string };
    };

// Record only explicit fields. Never copy a request body, credentials, or customer contact data here.
export function logActivity(tx: Prisma.TransactionClient, actor: Employee, change: Change) {
  return tx.activityEntry.create({
    data: { userId: actor.id, actorName: actor.name, actorRole: actor.role, ...change },
  });
}
