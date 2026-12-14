import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Bounds the work one upload can cause: 15 MB of scanned pages is otherwise minutes of CPU. */
export const MAX_OCR_PAGES = 40;
const RENDER_DPI = "300";
const STEP_TIMEOUT_MS = 60_000;
const MAX_OUTPUT_BYTES = 10 * 1024 * 1024;
const LANGUAGE = "eng";

export type OcrStatus = { available: true } | { available: false; reason: string };

let status: Promise<OcrStatus> | null = null;

/** OCR needs poppler (pdftoppm) and tesseract on PATH. Checked once per process; the server logs the reason when it's off. */
export function ocrStatus(): Promise<OcrStatus> {
  status ??= Promise.all([run("pdftoppm", ["-v"], { timeout: STEP_TIMEOUT_MS }), run("tesseract", ["--version"], { timeout: STEP_TIMEOUT_MS })]).then(
    (): OcrStatus => ({ available: true }),
    (e: Error): OcrStatus => ({ available: false, reason: e.message }),
  );
  return status;
}

/** Renders each page to an image and reads it with tesseract. Files go to a private temp folder that is always removed. */
export async function ocrPdf(pdf: Buffer): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "countersign-ocr-"));
  try {
    const input = join(dir, "input.pdf");
    await writeFile(input, pdf, { mode: 0o600 });
    await run("pdftoppm", ["-r", RENDER_DPI, "-gray", "-l", String(MAX_OCR_PAGES), "-png", input, join(dir, "page")], { timeout: STEP_TIMEOUT_MS * 2 });
    const pages = (await readdir(dir)).filter((f) => f.startsWith("page") && f.endsWith(".png")).sort();
    const texts: string[] = [];
    for (const page of pages) {
      const { stdout } = await run("tesseract", [join(dir, page), "stdout", "-l", LANGUAGE], { timeout: STEP_TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES });
      texts.push(stdout.trim());
    }
    return texts.join("\n\n");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
