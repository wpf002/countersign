import { classifyEvidence, type EvidenceType } from "@countersign/core";
import { unzipSync } from "fflate";
import { MAX_TEXT_CHARS, MAX_UPLOAD_BYTES, extractText, mimeFor, sha256, sniff } from "./lib/extract.js";
import { HttpError, addDocument, audit, resolveInvite, type Ctx } from "./service.js";

const MAX_FILES = 25;
const MB = 1024 * 1024;
/** Uncompressed bytes across the whole package; refuses zip bombs before anything is inflated. */
const MAX_TOTAL_BYTES = 4 * MAX_UPLOAD_BYTES;
const IGNORED = /(^|\/)(__MACOSX|\.)/;

export interface PackageResult {
  added: { name: string; type: EvidenceType }[];
  skipped: { name: string; reason: string }[];
}

/** Opens the archive, keeping only regular files under the per-file and total size caps. */
function unpack(bytes: Buffer): { files: [string, Uint8Array][]; skipped: PackageResult["skipped"] } {
  const skipped: PackageResult["skipped"] = [];
  let total = 0;
  let accepted = 0;
  const files = unzipSync(new Uint8Array(bytes), {
    filter: (entry) => {
      if (entry.name.endsWith("/") || IGNORED.test(entry.name)) return false;
      if (entry.originalSize > MAX_UPLOAD_BYTES) {
        skipped.push({ name: entry.name, reason: `Over ${MAX_UPLOAD_BYTES / MB} MB` });
        return false;
      }
      total += entry.originalSize;
      accepted++;
      if (accepted > MAX_FILES || total > MAX_TOTAL_BYTES) throw new HttpError(413, `Packages are limited to ${MAX_FILES} files and ${MAX_TOTAL_BYTES / MB} MB unpacked`);
      return true;
    },
  });
  return { files: Object.entries(files), skipped };
}

function openPackage(bytes: Buffer) {
  try {
    return unpack(bytes);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(422, "That zip couldn't be opened");
  }
}

/**
 * Adds each document in a vendor's trust-center export (the zip SafeBase, Whistic and similar
 * portals download) to the request, naming each one's evidence type from its title and text.
 */
export async function importTrustPackage(ctx: Ctx, token: string, bytes: Buffer): Promise<PackageResult> {
  const invite = await resolveInvite(ctx, token);
  const { files, skipped } = openPackage(bytes);
  const added: PackageResult["added"] = [];
  const uploadedBy = `vendor <${invite.email}>`;
  for (const [path, content] of files) {
    const name = (path.split("/").pop() ?? path).replace(/[^\w.\- ()]/g, "_");
    const buffer = Buffer.from(content);
    const kind = sniff(buffer, name);
    if (!kind) {
      skipped.push({ name, reason: "Not a PDF, DOCX or text file" });
      continue;
    }
    const extracted = await extractText(buffer, kind).catch(() => null);
    if (!extracted?.text.trim()) {
      skipped.push({ name, reason: "No readable text" });
      continue;
    }
    const type = classifyEvidence(name, extracted.text);
    await addDocument(ctx, { requestId: invite.requestId, type, name, mimeType: mimeFor(kind), bytes: buffer, text: extracted.text.slice(0, MAX_TEXT_CHARS), ocr: extracted.ocr, sha256: sha256(buffer), expiresAt: null, uploadedBy, fromVendor: true });
    added.push({ name, type });
  }
  if (!added.length && !skipped.length) throw new HttpError(422, "That zip has no documents in it");
  await audit(ctx, invite.requestId, uploadedBy, "trust_package.imported", { added, skipped });
  return { added, skipped };
}
