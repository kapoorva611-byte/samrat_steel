export const PERMISSIONS = [
  "catalogue.view",
  "catalogue.manage",
  "stock.view",
  "sales.use",
  "stock.request",
  "returns.record",
  "stock.manage",
  "stock.transfer",
  "purchases.manage",
  "costs.view",
  "dashboard.view",
  "users.manage",
  "godowns.manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];
