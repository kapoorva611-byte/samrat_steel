import { expect, it } from "vitest";
import { deliveryCount, receiptTotals } from "./receiptMath";

it("counts current deliveries once, excluding drafts and superseded or rejected counts", () => {
  const lines = ["DRAFT", "RETURNED", "REJECTED", "APPROVED", "PENDING"].map(status => ({
    goodsReceipt: { status },
    physicallyReceivedQty: status === "PENDING" ? 20 : 980,
    approvedQty: status === "APPROVED" ? 970 : null,
  }));
  expect(receiptTotals(lines)).toEqual({ physicallyReceived: 1000, approved: 970 });
});

it("keeps damage and rejections separate from undelivered units", () => {
  expect(deliveryCount(1000, 980, 10, 0)).toEqual({ usable: 970, short: 20, invalid: false });
  expect(deliveryCount(20, 20, 0, 1)).toEqual({ usable: 19, short: 0, invalid: false });
  for (const received of [-1, 1.2, 21, NaN]) expect(deliveryCount(20, received, 0, 0).invalid).toBe(true);
  expect(deliveryCount(20, 3, 2, 2).invalid).toBe(true);
});
