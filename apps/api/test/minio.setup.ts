/**
 * Starts a throwaway MinIO (S3-compatible) server for the object storage tests, with a built-in
 * KMS key so server-side encryption works as it does on S3. Needs the `minio` binary on PATH.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";

const READY_TIMEOUT_MS = 20_000;
const POLL_MS = 200;
const BUCKET = "countersign-test";

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (typeof address === "object" && address ? resolve(address.port) : reject(new Error("No port"))));
    });
  });
}

async function createBucketWhenReady(client: S3Client, child: ChildProcess) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`minio exited with code ${child.exitCode}`);
    try {
      await client.send(new CreateBucketCommand({ Bucket: BUCKET }));
      return;
    } catch (e) {
      if (Date.now() > deadline) throw new Error(`minio didn't start: ${(e as Error).message}`);
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }
}

export default async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "countersign-minio-"));
  const port = await freePort();
  const consolePort = await freePort();
  const accessKey = "countersign";
  const secretKey = randomBytes(16).toString("hex");
  const child = spawn("minio", ["server", dir, "--address", `127.0.0.1:${port}`, "--console-address", `127.0.0.1:${consolePort}`, "--quiet"], {
    env: { ...process.env, MINIO_ROOT_USER: accessKey, MINIO_ROOT_PASSWORD: secretKey, MINIO_KMS_SECRET_KEY: `countersign-test:${randomBytes(32).toString("base64")}` },
    stdio: "ignore",
  });
  const endpoint = `http://127.0.0.1:${port}`;
  const client = new S3Client({ region: "us-east-1", endpoint, forcePathStyle: true, credentials: { accessKeyId: accessKey, secretAccessKey: secretKey } });
  await createBucketWhenReady(client, child);
  Object.assign(process.env, { TEST_S3_ENDPOINT: endpoint, TEST_S3_BUCKET: BUCKET, TEST_S3_ACCESS_KEY_ID: accessKey, TEST_S3_SECRET_ACCESS_KEY: secretKey });
  return async () => {
    child.kill();
    await rm(dir, { recursive: true, force: true });
  };
}
