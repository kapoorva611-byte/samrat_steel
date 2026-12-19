export const PERMISSIONS = [
  "catalogue.view",
  "catalogue.manage",
  "stock.view",
  "stock.receive",
  "stock.transfer",
  "stock.adjust",
  "costs.view",
  "dashboard.view",
  "users.manage",
  "godowns.manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];
