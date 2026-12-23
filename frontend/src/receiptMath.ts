type ReceiptLine = {
  goodsReceipt: { status: string };
  physicallyReceivedQty: number;
  approvedQty: number | null;
};

export function receiptTotals(lines: ReceiptLine[]) {
  let physicallyReceived = 0;
  let approved = 0;
  for (const line of lines) {
    const status = line.goodsReceipt.status;
    if (status !== "PENDING" && status !== "APPROVED") continue;
    physicallyReceived += line.physicallyReceivedQty;
    if (status === "APPROVED") approved += line.approvedQty ?? 0;
  }
  return { physicallyReceived, approved };
}

export function deliveryCount(expected: number, received: number, damaged: number, rejected: number) {
  const usable = received - damaged - rejected;
  const short = expected - received;
  const invalid = ![received, damaged, rejected].every(n => Number.isInteger(n) && n >= 0)
    || usable < 0 || short < 0;
  return { usable, short, invalid };
}
