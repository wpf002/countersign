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

export function decryptBytes(sealed: Buffer, keyBase64: string): Buffer {
  const iv = sealed.subarray(0, IV_BYTES);
  const tag = sealed.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const decipher = createDecipheriv(ALGORITHM, Buffer.from(keyBase64, "base64"), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(sealed.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
}

export interface StoredDocument {
  bytes: Uint8Array;
  text: string;
  encrypted: boolean;
}

export const sealText = (text: string, keyBase64: string) => encryptBytes(Buffer.from(text, "utf8"), keyBase64).toString("base64");

/** Documents uploaded before encryption was turned on are read as stored. */
export function openText(doc: Pick<StoredDocument, "text" | "encrypted">, keyBase64: string): string {
  return doc.encrypted ? decryptBytes(Buffer.from(doc.text, "base64"), keyBase64).toString("utf8") : doc.text;
}

export function openBytes(doc: Pick<StoredDocument, "bytes" | "encrypted">, keyBase64: string): Buffer {
  const stored = Buffer.from(doc.bytes);
  return doc.encrypted ? decryptBytes(stored, keyBase64) : stored;
}
