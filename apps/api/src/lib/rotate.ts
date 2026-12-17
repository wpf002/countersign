import type { Db } from "../db.js";
import { decryptBytes, encryptBytes, sealText } from "./crypto.js";
import { openSecret, sealSecret } from "./integration-config.js";

const BATCH_SIZE = 50;

/**
 * Re-seals every encrypted document under keys[0]. Rows already under it are rewritten too,
 * which is harmless and keeps the pass simple. Returns how many rows were rewritten.
 */
export async function reencryptDocuments(db: Db, keys: readonly string[]): Promise<number> {
  const [current] = keys;
  if (!current) throw new Error("No encryption key configured");
  let cursor: string | undefined;
  let rewritten = 0;
  for (;;) {
    const batch = await db.document.findMany({
      where: { encrypted: true },
      select: { id: true, text: true, bytes: true },
      orderBy: { id: "asc" },
      take: BATCH_SIZE,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    });
    if (!batch.length) return rewritten;
    for (const doc of batch) {
      const text = decryptBytes(Buffer.from(doc.text, "base64"), keys).toString("utf8");
      const bytes = doc.bytes ? new Uint8Array(encryptBytes(decryptBytes(Buffer.from(doc.bytes), keys), current)) : null;
      await db.document.update({ where: { id: doc.id }, data: { text: sealText(text, current), ...(bytes ? { bytes } : {}) } });
      rewritten++;
    }
    cursor = batch[batch.length - 1]!.id;
  }
}

/** Re-seals every stored integration secret under keys[0]. */
export async function reencryptIntegrationSecrets(db: Db, keys: readonly string[]): Promise<number> {
  const [current] = keys;
  if (!current) throw new Error("No encryption key configured");
  const rows = await db.integration.findMany({ select: { id: true, secret: true } });
  for (const row of rows) await db.integration.update({ where: { id: row.id }, data: { secret: sealSecret(openSecret(row.secret, keys), current) } });
  return rows.length;
}
