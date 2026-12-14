import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { Env } from "../env.js";

export const SIGNED_URL_SECONDS = 300;
const REQUEST_TIMEOUT_MS = 30_000;

/** Private bucket, server-side encrypted objects, downloads only through short-lived signed URLs. */
export class DocumentStore {
  constructor(
    private readonly client: S3Client,
    private readonly bucket: string,
  ) {}

  async put(key: string, bytes: Buffer, contentType: string): Promise<void> {
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: bytes, ContentType: contentType, ServerSideEncryption: "AES256" }));
  }

  async remove(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  /** The URL forces a download with the stored name and type, whatever the object's metadata says. */
  signedDownloadUrl(key: string, filename: string, contentType: string): Promise<string> {
    const disposition = `attachment; filename="${filename.replace(/["\\\r\n]/g, "")}"`;
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key, ResponseContentDisposition: disposition, ResponseContentType: contentType }), { expiresIn: SIGNED_URL_SECONDS });
  }
}

export function documentStoreFromEnv(env: Env): DocumentStore | null {
  if (!env.S3_BUCKET) return null;
  const credentials = env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY ? { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY } : undefined;
  const client = new S3Client({
    region: env.S3_REGION,
    endpoint: env.S3_ENDPOINT,
    forcePathStyle: !!env.S3_ENDPOINT,
    credentials,
    requestHandler: { requestTimeout: REQUEST_TIMEOUT_MS },
  });
  return new DocumentStore(client, env.S3_BUCKET);
}
