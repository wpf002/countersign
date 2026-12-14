import { createHash } from "node:crypto";
import { ocrPdf, ocrStatus } from "./ocr.js";

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
export const MAX_TEXT_CHARS = 2_000_000;
/** Fewer real characters than this per page means a scanned PDF with no text layer. */
const MIN_TEXT_CHARS_PER_PAGE = 40;

export interface Extracted {
  text: string;
  ocr: boolean;
}

const TYPES: Record<string, string> = {
  "text/plain": "txt",
  "text/markdown": "md",
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
};

export function sha256(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

/** Decides the real file kind from magic bytes, not the client's claimed mimetype. */
export function sniff(buf: Buffer, filename: string): "pdf" | "docx" | "txt" | null {
  if (buf.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf";
  if (buf[0] === 0x50 && buf[1] === 0x4b && /\.docx$/i.test(filename)) return "docx";
  if (/\.(txt|md)$/i.test(filename) && !buf.subarray(0, 4096).includes(0)) return "txt";
  return null;
}

export function mimeFor(kind: "pdf" | "docx" | "txt"): string {
  return Object.entries(TYPES).find(([, v]) => v === kind)?.[0] ?? "text/plain";
}

export const looksScanned = (text: string, pages: number) => text.replace(/\s+/g, "").length < MIN_TEXT_CHARS_PER_PAGE * Math.max(1, pages);

export async function extractText(buf: Buffer, kind: "pdf" | "docx" | "txt"): Promise<Extracted> {
  if (kind === "txt") return { text: buf.toString("utf8"), ocr: false };
  if (kind === "docx") {
    const mammoth = await import("mammoth");
    const res = await mammoth.extractRawText({ buffer: buf });
    return { text: res.value, ocr: false };
  }
  const { extractText: pdfText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { text, totalPages } = await pdfText(pdf, { mergePages: false });
  const layer = (Array.isArray(text) ? text : [text]).join("\n\n");
  if (!looksScanned(layer, totalPages) || !(await ocrStatus()).available) return { text: layer, ocr: false };
  return { text: await ocrPdf(buf), ocr: true };
}
