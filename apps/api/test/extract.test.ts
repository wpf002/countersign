import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { extractText, looksScanned } from "../src/lib/extract.js";
import { FIX } from "./helpers.js";

describe("text extraction", () => {
  it("treats a PDF with almost no text per page as scanned", () => {
    expect(looksScanned("", 3)).toBe(true);
    expect(looksScanned("  \n Page 1 \n", 1)).toBe(true);
    expect(looksScanned("x".repeat(500), 3)).toBe(false);
  });

  it("uses the text layer when the PDF has one", async () => {
    const result = await extractText(readFileSync(join(FIX, "soc2-northwind.pdf")), "pdf");
    expect(result.ocr).toBe(false);
    expect(result.text).toContain("Northwind");
  });

  it("falls back to OCR for a scanned PDF", async () => {
    const result = await extractText(readFileSync(join(FIX, "soc2-northwind-scanned.pdf")), "pdf");
    expect(result.ocr).toBe(true);
    expect(result.text).toContain("INDEPENDENT SERVICE AUDITOR");
  });
});
