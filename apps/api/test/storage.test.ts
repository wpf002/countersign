/** Document bytes in object storage (MinIO standing in for S3), downloads by signed URL. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createDb } from "../src/db.js";
import { loadEnv } from "../src/env.js";
import { FIX, intake, multipart, sessionCache } from "./helpers.js";

const s3 = {
  S3_ENDPOINT: process.env.TEST_S3_ENDPOINT,
  S3_BUCKET: process.env.TEST_S3_BUCKET,
  S3_ACCESS_KEY_ID: process.env.TEST_S3_ACCESS_KEY_ID,
  S3_SECRET_ACCESS_KEY: process.env.TEST_S3_SECRET_ACCESS_KEY,
};
const env = loadEnv({ NODE_ENV: "test", ...s3 });
const db = createDb(env.DATABASE_URL);
const client = new S3Client({ region: env.S3_REGION, endpoint: env.S3_ENDPOINT, forcePathStyle: true, credentials: { accessKeyId: env.S3_ACCESS_KEY_ID!, secretAccessKey: env.S3_SECRET_ACCESS_KEY! } });
let app: Awaited<ReturnType<typeof buildApp>>["app"];
const login = sessionCache(() => app, env.WEB_ORIGIN);

beforeAll(async () => {
  ({ app } = await buildApp({ db, env }));
});
afterAll(async () => {
  await app.close();
  await db.$disconnect();
});

async function uploadSoc2(file: string, mimeType: string) {
  const dana = await login("dana@example.com");
  const sam = await login("sam@example.com");
  const { id } = (await app.inject({ method: "POST", url: "/api/requests", payload: { ...intake, vendorName: `Stored ${Date.now()}` }, headers: dana })).json();
  const content = readFileSync(join(FIX, file));
  const form = multipart({ type: "SOC2" }, { name: file, content, type: mimeType });
  const res = await app.inject({ method: "POST", url: `/api/requests/${id}/documents`, payload: form.payload, headers: { ...sam, ...form.headers } });
  expect(res.statusCode).toBe(201);
  return { doc: res.json() as { id: string }, content, sam };
}

describe("object storage", () => {
  it("keeps bytes out of Postgres, encrypts the object and serves it by signed URL", async () => {
    const { doc, content, sam } = await uploadSoc2("soc2-northwind.pdf", "application/pdf");
    const row = await db.document.findUniqueOrThrow({ where: { id: doc.id } });
    expect(row.bytes).toBeNull();
    expect(row.storageKey).toMatch(/^documents\//);
    const head = await client.send(new HeadObjectCommand({ Bucket: env.S3_BUCKET, Key: row.storageKey! }));
    expect(head.ServerSideEncryption).toBe("AES256");

    const download = await app.inject({ method: "GET", url: `/api/documents/${doc.id}/download`, headers: sam });
    expect(download.statusCode).toBe(302);
    expect(download.headers["cache-control"]).toBe("no-store");
    const signed = new URL(download.headers.location as string);
    expect(signed.origin).toBe(env.S3_ENDPOINT);
    expect(Number(signed.searchParams.get("X-Amz-Expires"))).toBe(300);
    const fetched = await fetch(signed);
    expect(fetched.headers.get("content-disposition")).toBe('attachment; filename="soc2-northwind.pdf"');
    expect(Buffer.from(await fetched.arrayBuffer()).equals(content)).toBe(true);
  });

  it("refuses the object without a signature", async () => {
    const { doc } = await uploadSoc2("soc2-northwind.pdf", "application/pdf");
    const row = await db.document.findUniqueOrThrow({ where: { id: doc.id } });
    const res = await fetch(`${env.S3_ENDPOINT}/${env.S3_BUCKET}/${row.storageKey}`);
    expect(res.status).toBe(403);
  });

  it("reads a scanned PDF with OCR and marks the text as OCR", async () => {
    const { doc, sam } = await uploadSoc2("soc2-northwind-scanned.pdf", "application/pdf");
    const text = (await app.inject({ method: "GET", url: `/api/documents/${doc.id}/text`, headers: sam })).json();
    expect(text.ocr).toBe(true);
    expect(text.text).toContain("SOC 2 Type II");
    expect(text.text).toContain("Northwind Analytics");
  });
});
