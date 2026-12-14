import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createDb } from "../src/db.js";
import { loadEnv } from "../src/env.js";
import { decryptBytes, encryptBytes, openBytes, openText, sealText } from "../src/lib/crypto.js";
import { reencryptDocuments } from "../src/lib/rotate.js";

const newKey = () => randomBytes(32).toString("base64");
const key = newKey();

describe("document encryption", () => {
  it("round-trips bytes and text without leaving plaintext in storage", () => {
    const plain = Buffer.from("Each party's aggregate liability shall not exceed the fees paid.");
    const sealed = encryptBytes(plain, key);
    expect(sealed.includes(plain)).toBe(false);
    expect(decryptBytes(sealed, [key]).equals(plain)).toBe(true);
    const text = sealText("SOC 2 Type II", key);
    expect(text).not.toContain("SOC 2");
    expect(openText({ text, encrypted: true }, [key])).toBe("SOC 2 Type II");
  });

  it("uses a fresh IV, so the same file encrypts differently each time", () => {
    const plain = Buffer.from("same");
    expect(encryptBytes(plain, key).equals(encryptBytes(plain, key))).toBe(false);
  });

  it("rejects tampered ciphertext and keys it wasn't sealed with", () => {
    const sealed = encryptBytes(Buffer.from("contract"), key);
    const tampered = Buffer.from(sealed);
    tampered[tampered.length - 1]! ^= 1;
    expect(() => decryptBytes(tampered, [key])).toThrow(/No configured key/);
    expect(() => decryptBytes(sealed, [newKey()])).toThrow(/No configured key/);
  });

  it("decrypts with a previous key after rotation", () => {
    const old = newKey();
    const sealed = encryptBytes(Buffer.from("before rotation"), old);
    expect(decryptBytes(sealed, [newKey(), old]).toString()).toBe("before rotation");
  });

  it("reads documents stored before encryption as they are", () => {
    expect(openText({ text: "plain", encrypted: false }, [key])).toBe("plain");
    expect(openBytes({ bytes: new Uint8Array([1, 2]), encrypted: false }, [key]).equals(Buffer.from([1, 2]))).toBe(true);
  });
});

describe("key rotation", () => {
  const env = loadEnv({ NODE_ENV: "test" });
  const db = createDb(env.DATABASE_URL);
  afterAll(() => db.$disconnect());

  it("re-seals every document under the new key so the old one can be dropped", async () => {
    const request = await db.vendorRequest.findFirstOrThrow();
    const oldKey = env.FILE_ENCRYPTION_KEY;
    const doc = await db.document.create({
      data: { requestId: request.id, type: "OTHER", name: "rotate.txt", mimeType: "text/plain", size: 5, sha256: "x", version: 999, current: false, encrypted: true, uploadedBy: "test", text: sealText("rotate me", oldKey), bytes: new Uint8Array(encryptBytes(Buffer.from("bytes"), oldKey)) },
    });
    const rotated = newKey();
    expect(await reencryptDocuments(db, [rotated, oldKey])).toBeGreaterThan(0);
    const after = await db.document.findUniqueOrThrow({ where: { id: doc.id } });
    expect(openText(after, [rotated])).toBe("rotate me");
    expect(openBytes(after, [rotated]).toString()).toBe("bytes");
    await reencryptDocuments(db, [oldKey, rotated]);
    await db.document.delete({ where: { id: doc.id } });
  });
});
