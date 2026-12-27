import { describe, it, expect } from "vitest";
import { blankForm, blankPayment, discount, paise, settlement, standard, stockException } from "./model";

describe("billing and Khata", () => {
  it("leaves credit unpaid and records no new cash when an advance covers a sale", () => {
    const payment = blankPayment();
    expect(settlement("Credit", "199.98", [payment])).toEqual([]);
    expect(settlement("Cash", "0.00", [payment])).toEqual([]);
    expect(settlement("Cash", "199.98", [payment])).toEqual([{ ...payment, amount: "199.98" }]);
  });
  it("retains split amounts exactly for repeated partial collections", () => {
    const parts = [
      { ...blankPayment(), amount: "20.15" },
      { ...blankPayment(), amount: "20.35", method: "UPI", confirmed: true, reference: "DEMO" },
    ];
    expect(settlement("Split", "100.00", parts).reduce((n, p) => n + paise(p.amount), 0)).toBe(4050);
    expect(paise("13.009")).toBe(0);
    expect(paise("-1")).toBe(0);
  });
  it("starts with no debt or receipt and clears exception approvals on quantity changes", () => {
    const bill = blankForm("BILL", 2);
    expect(bill.payments).toEqual([]);
    expect(bill.dueDate).toBe("");
    const line = {
      variantId: 1,
      name: "Chair",
      model: "AC",
      option: "Red",
      quantity: 2,
      rate: "100",
      hsn: "",
      discount: discount(),
      stockVersion: "old",
      physical: 8,
      untracked: 0,
    };
    expect(stockException(line)).toBe(true);
    expect(stockException(standard(line))).toBe(false);
    expect(standard({ ...line, untracked: 1 }).stockVersion).toBe("");
  });
});
