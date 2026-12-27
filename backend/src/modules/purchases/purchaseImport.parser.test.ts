import { resolveGrid } from "./invoiceGrid.js";
import { describe, expect, it } from "vitest";
import { extractSupplierDetails, parsePurchaseText } from "./purchaseImport.parser.js";

describe("supplier details from invoice text", () => {
  it("extracts seller contact data without taking buyer contact details", () => {
    const supplier = extractSupplierDetails(`ACME FURNITURE PRIVATE LIMITED
Address: 14 Industrial Estate, Patna, Bihar
Phone: 9876543210
Email: sales@acme.example
GSTIN: 10ABCDE1234F1Z5
Bill To: Samrat Steel
Phone: 9123456780
Email: accounts@samrat.example`);

    expect(supplier).toEqual({
      name: "ACME FURNITURE PRIVATE LIMITED",
      address: "14 Industrial Estate, Patna, Bihar",
      phone: "9876543210",
      email: "sales@acme.example",
      gstin: "10ABCDE1234F1Z5",
    });
  });

  it("leaves ambiguous repeated seller phone numbers blank", () => {
    const supplier = extractSupplierDetails(`Vendor Name: ACME Furniture
Phone: 9876543210
Alternate Phone: 9123456780
GSTIN: 10ABCDE1234F1Z5`);
    expect(supplier.name).toBe("ACME Furniture");
    expect(supplier.phone).toBeNull();
  });
});
it("reads the seller, bill and HSN table without mistaking HSN or tax percentages for product codes or prices", () => {
  const data = parsePurchaseText(`TAX INVOICE
EXAMPLE PLASTICS PVT LTD      Bill No : 02775
Industrial Area               Bill Date : 12/12/2026
Patna Bihar 844101            Due Date : 20/12/2026
GSTIN : 10ABCDE1234F1Z5
Bill To: SAMRAT STEEL
S.No Product Description HSN / SAC Total QTY Unit Rate Discount Taxable CGST SGST
1 SAPPHIRE SHARK CHAIR 94037000 72.000 U 191.02 5.00 687.67 13065.77
2 WONDER CHAIR 94037000 72.000 U 232.54 5.00 837.14 15905.74
Total 144.000 -1524.81 28971.51
Add: CGST 9.000 % 2607.44
Add: SGST 9.000 % 2607.44
Invoice Total : 34186.39`);
  expect(data).toMatchObject({
    invoiceNumber: "02775",
    invoiceDate: "2026-12-12",
    printedQuantity: 144,
    supplier: { name: "EXAMPLE PLASTICS PVT LTD", gstin: "10ABCDE1234F1Z5" },
    invoiceTotal: "34186.39",
    subtotal: "28971.51",
    taxTotal: "5214.88",
    discountTotal: "1524.81",
  });
  expect(data.lines).toHaveLength(2);
  expect(data.lines[0]).toMatchObject({
    description: "SAPPHIRE SHARK CHAIR",
    supplierProductCode: null,
    quantity: 72,
    unitCost: "191.02",
  });
});

it("keeps missing bill numbers, impossible dates and buyer details out of the seller fields", () => {
  const data = parsePurchaseText(
    "TAX INVOICE\nBill Date: 31/02/2026\nBill To SAMRAT STEEL\nGSTIN 10ABCDE1234F1Z5",
  );
  expect(data.invoiceDate).toBeNull();
  expect(data.invoiceNumber).toBeNull();
  expect(data.supplier.gstin).toBeNull();
});
it("reads unit rates without treating totals as prices", () => {
  const result = parsePurchaseText("Product  Quantity  Unit Cost (₹)  Amount\nOak chair  4  500.25  2001.00");
  expect(result.lines[0]).toMatchObject({ quantity: 4, unitCost: "500.25", lineTotal: "2001.00" });
});

it("keeps HSNs, GST percentages and dropped decimal points out of quantities and rates", () => {
  const result = parsePurchaseText(
    "Product Description   HSN   Total QTY   Rate   Discount   Taxable   CGST\n" +
      "Oak armchair   940360001 16000 U 28725 500 9.00 418.12\n" +
      "Cabinet   940320001   900   105.60   9.00\n" +
      "TOTAL 16.000",
    true,
  );
  expect(result.printedQuantity).toBe(16);
  expect(result.lines).toHaveLength(2);
  expect(result.lines[1]).toMatchObject({ description: "Cabinet", quantity: null, unitCost: null });
  expect(result.lines[0]).toMatchObject({ description: "Oak armchair", quantity: null, unitCost: null });
});

it("uses the printed amounts to recover missing points only when they balance", () => {
  const cells = [
    {
      qty: ["16.000", "16000"],
      price: ["28725", "28725"],
      amount: ["436620", "4366.20"],
      discount: ["229.80"],
    },
    { qty: ["12000"], price: ["118.35"], amount: ["1463.19"], discount: ["77.01"] },
    { qty: ["28.000"], price: [], amount: ["5829.39"], discount: ["306.81"] },
  ].map((row, i) => ({ ...row, name: "Example " + i, alternatives: [], rawText: "sample" }));
  const result = resolveGrid(cells);
  expect(result.printedQuantity).toBe(28);
  expect(result.lines.map((l) => [l.quantity, l.unitCost])).toEqual([
    [16, "287.25"],
    [12, "128.35"],
  ]);
  cells[2]!.qty = ["38.000"];
  expect(resolveGrid(cells).lines[1]?.unitCost).toBeNull();
});
it("does not accept a column of undotted OCR numbers as large inventory quantities", () => {
  const data = resolveGrid(
    ["24000", "125000", "149000"].map((qty) => ({
      rawText: "synthetic",
      name: "Wood bench",
      alternatives: [],
      qty: [qty],
      price: [],
      amount: [],
      discount: [],
    })),
  );
  expect(data.printedQuantity).toBeNull();
  expect(data.lines.every((l) => l.quantity === null && l.unitCost === null)).toBe(true);
});
