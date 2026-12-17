import type { Db } from "../db.js";

/** Vendor-wide evidence; the MSA and DPA are per deal and always collected fresh. */
const REUSABLE_TYPES = ["SOC2", "ISO27001", "PENTEST", "INSURANCE", "BCP", "BRIDGE_LETTER"] as const;
/** A document this close to expiry would trigger a renewal at once, so it is not carried over. */
const REUSE_MIN_DAYS_LEFT = 30;
const DAY_MS = 86_400_000;

/**
 * Copies the newest current, unexpired evidence of each reusable type from the vendor's other
 * requests onto a new one, so the vendor is not asked to upload it again. Returns the copied types.
 */
export async function reuseVendorEvidence(db: Db, target: { id: string; vendorId: string }, at: Date): Promise<string[]> {
  const cutoff = new Date(at.getTime() + REUSE_MIN_DAYS_LEFT * DAY_MS);
  const candidates = await db.document.findMany({
    where: {
      current: true,
      type: { in: [...REUSABLE_TYPES] },
      requestId: { not: target.id },
      request: { vendorId: target.vendorId, status: { not: "REJECTED" } },
      OR: [{ expiresAt: null }, { expiresAt: { gt: cutoff } }],
    },
    include: { request: { select: { number: true } } },
    orderBy: { createdAt: "desc" },
  });
  const newestByType = new Map<string, (typeof candidates)[number]>();
  for (const doc of candidates) if (!newestByType.has(doc.type)) newestByType.set(doc.type, doc);
  for (const doc of newestByType.values()) {
    await db.document.create({
      data: {
        requestId: target.id,
        type: doc.type,
        name: doc.name,
        mimeType: doc.mimeType,
        size: doc.size,
        sha256: doc.sha256,
        version: 1,
        bytes: doc.bytes,
        storageKey: doc.storageKey,
        text: doc.text,
        ocr: doc.ocr,
        encrypted: doc.encrypted,
        expiresAt: doc.expiresAt,
        uploadedBy: `reused from CS-${String(doc.request.number).padStart(4, "0")}`,
        fromVendor: doc.fromVendor,
        createdAt: at,
      },
    });
  }
  return [...newestByType.keys()];
}
