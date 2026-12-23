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
  expect(data).toMatchObject({ invoiceNumber:"02775",invoiceDate:"2026-12-12",printedQuantity:144,
    supplier:{name:"EXAMPLE PLASTICS PVT LTD",gstin:"10ABCDE1234F1Z5"},
    invoiceTotal:"34186.39",subtotal:"28971.51",taxTotal:"5214.88",discountTotal:"1524.81" });
  expect(data.lines).toHaveLength(2);
  expect(data.lines[0]).toMatchObject({description:"SAPPHIRE SHARK CHAIR",supplierProductCode:null,quantity:72,unitCost:"191.02"});
});

it("keeps missing bill numbers, impossible dates and buyer details out of the seller fields",()=>{
  const data=parsePurchaseText("TAX INVOICE\nBill Date: 31/02/2026\nBill To SAMRAT STEEL\nGSTIN 10ABCDE1234F1Z5");
  expect(data.invoiceDate).toBeNull();
  expect(data.invoiceNumber).toBeNull();
  expect(data.supplier.gstin).toBeNull();
});
