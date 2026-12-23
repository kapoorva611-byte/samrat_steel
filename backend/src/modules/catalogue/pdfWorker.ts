import { once } from "node:events";
import { readPdf, type PdfInput } from "./pdfReader.js";
async function deliver(message: unknown) {
  const ready = once(process, "message");
  process.send!(message);
  await ready;
}
process.once("message", async (input: PdfInput) => {
  try {
    await readPdf(input, deliver, (number, total) => deliver({ number, total, failed: true }));
    process.send!({ done: true });
  } catch {
    process.send!({
      error: "Could not read this document. Check for password protection, damage or more than 1,000 pages.",
    });
  } finally {
    process.disconnect?.();
  }
});
