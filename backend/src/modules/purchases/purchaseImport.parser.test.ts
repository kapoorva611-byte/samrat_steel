import { describe, expect, it } from "vitest";
import { extractSupplierDetails } from "./purchaseImport.parser.js";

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
