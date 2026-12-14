import { createHash } from "node:crypto";

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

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

export async function extractText(buf: Buffer, kind: "pdf" | "docx" | "txt"): Promise<string> {
  if (kind === "txt") return buf.toString("utf8");
  if (kind === "docx") {
    const mammoth = await import("mammoth");
    const res = await mammoth.extractRawText({ buffer: buf });
    return res.value;
  }
  const { extractText: pdfText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { text } = await pdfText(pdf, { mergePages: false });
  return (Array.isArray(text) ? text : [text]).join("\n\n");
}
