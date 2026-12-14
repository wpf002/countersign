import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Returns iv + auth tag + ciphertext. The tag makes any tampering fail on decrypt. */
export function encryptBytes(plain: Buffer, keyBase64: string): Buffer {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, Buffer.from(keyBase64, "base64"), iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

function decryptWithKey(sealed: Buffer, keyBase64: string): Buffer {
  const iv = sealed.subarray(0, IV_BYTES);
  const tag = sealed.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const decipher = createDecipheriv(ALGORITHM, Buffer.from(keyBase64, "base64"), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(sealed.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
}

/** Tries each key in order. A wrong key fails the GCM tag check, so trying is safe. */
export function decryptBytes(sealed: Buffer, keys: readonly string[]): Buffer {
  for (const key of keys) {
    try {
      return decryptWithKey(sealed, key);
    } catch (e) {
      if (!(e instanceof Error) || !/unable to authenticate|auth/i.test(e.message)) throw e;
    }
  }
  throw new Error("No configured key decrypts this document");
}

export interface StoredDocument {
  bytes: Uint8Array | null;
  text: string;
  encrypted: boolean;
}

export const sealText = (text: string, keyBase64: string) => encryptBytes(Buffer.from(text, "utf8"), keyBase64).toString("base64");

/** Documents uploaded before encryption was turned on are read as stored. */
export function openText(doc: Pick<StoredDocument, "text" | "encrypted">, keys: readonly string[]): string {
  return doc.encrypted ? decryptBytes(Buffer.from(doc.text, "base64"), keys).toString("utf8") : doc.text;
}

/** Only for documents held in Postgres; object-storage documents are served by signed URL. */
export function openBytes(doc: Pick<StoredDocument, "bytes" | "encrypted">, keys: readonly string[]): Buffer {
  if (!doc.bytes) throw new Error("Document bytes are in object storage");
  const stored = Buffer.from(doc.bytes);
  return doc.encrypted ? decryptBytes(stored, keys) : stored;
}
