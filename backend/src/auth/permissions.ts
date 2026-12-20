export const PERMISSIONS = [
  "catalogue.view",
  "catalogue.manage",
  "stock.view",
  "stock.request",
  "stock.manage",
  "stock.transfer",
  "purchases.manage",
  "costs.view",
  "dashboard.view",
  "users.manage",
  "godowns.manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];
