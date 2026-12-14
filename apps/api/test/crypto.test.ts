import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptBytes, encryptBytes, openBytes, openText, sealText } from "../src/lib/crypto.js";

const key = randomBytes(32).toString("base64");

describe("document encryption", () => {
  it("round-trips bytes and text without leaving plaintext in storage", () => {
    const plain = Buffer.from("Each party's aggregate liability shall not exceed the fees paid.");
    const sealed = encryptBytes(plain, key);
    expect(sealed.includes(plain)).toBe(false);
    expect(decryptBytes(sealed, key).equals(plain)).toBe(true);
    const text = sealText("SOC 2 Type II", key);
    expect(text).not.toContain("SOC 2");
    expect(openText({ text, encrypted: true }, key)).toBe("SOC 2 Type II");
  });

  it("uses a fresh IV, so the same file encrypts differently each time", () => {
    const plain = Buffer.from("same");
    expect(encryptBytes(plain, key).equals(encryptBytes(plain, key))).toBe(false);
  });

  it("rejects tampered ciphertext and the wrong key", () => {
    const sealed = encryptBytes(Buffer.from("contract"), key);
    const tampered = Buffer.from(sealed);
    tampered[tampered.length - 1]! ^= 1;
    expect(() => decryptBytes(tampered, key)).toThrow();
    expect(() => decryptBytes(sealed, randomBytes(32).toString("base64"))).toThrow();
  });

  it("reads documents stored before encryption as they are", () => {
    expect(openText({ text: "plain", encrypted: false }, key)).toBe("plain");
    expect(openBytes({ bytes: new Uint8Array([1, 2]), encrypted: false }, key).equals(Buffer.from([1, 2]))).toBe(true);
  });
});
