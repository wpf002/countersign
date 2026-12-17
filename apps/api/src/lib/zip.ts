import { z } from "zod";

export const ZIP_API_URL = "https://api.ziphq.com";
/** Pinned so a breaking change on Zip's side can't alter responses under us. */
const ZIP_API_VERSION = "2024-06-06";
const REQUEST_TIMEOUT_MS = 10_000;
const PAGE_SIZE = 100;
const MAX_PAGES = 10;
/** Zip request status code for "awaiting approval". */
const AWAITING_APPROVAL = 1;
const SECURITY_REVIEW = "SECURITY_REVIEW";
const MAX_COMMENT_CHARS = 4000;
const MS_PER_SECOND = 1000;

const named = z.object({ name: z.string().nullish(), email: z.string().nullish() }).passthrough().nullish();

const requestSchema = z
  .object({
    id: z.string().min(1),
    request_number: z.union([z.string(), z.number()]).transform(String),
    name: z.string().nullish(),
    description: z.string().nullish(),
    vendor: named,
    requester: named,
    request_link: z.string().url().nullish(),
  })
  .passthrough();
export type ZipRequest = z.infer<typeof requestSchema>;

const pageSchema = z.object({ list: z.array(requestSchema), next_page_token: z.string().nullish() });

export interface Zip {
  /** Security reviews awaiting approval that were created after `since`. */
  openSecurityReviews(since: Date): Promise<ZipRequest[]>;
  comment(requestId: string, content: string): Promise<void>;
}

export function zipClient(apiKey: string, baseUrl = ZIP_API_URL): Zip {
  const headers = { "Zip-Api-Key": apiKey, "Zip-Api-Version": ZIP_API_VERSION, accept: "application/json", "content-type": "application/json" };
  const call = async (path: string, init: RequestInit = {}) => {
    const res = await fetch(new URL(path, baseUrl), { ...init, headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`Zip HTTP ${res.status}`);
    return res.json() as Promise<unknown>;
  };
  return {
    async openSecurityReviews(since) {
      const found: ZipRequest[] = [];
      let pageToken: string | null | undefined;
      for (let page = 0; page < MAX_PAGES; page++) {
        const query = new URLSearchParams({ request_type: SECURITY_REVIEW, status: String(AWAITING_APPROVAL), created_after: String(Math.floor(since.getTime() / MS_PER_SECOND)), sort_by: "create_time", sort_order: "asc", page_size: String(PAGE_SIZE) });
        if (pageToken) query.set("page_token", pageToken);
        const body = pageSchema.parse(await call(`/requests?${query}`));
        found.push(...body.list);
        pageToken = body.next_page_token;
        if (!pageToken) break;
      }
      return found;
    },
    async comment(requestId, content) {
      await call("/comments", { method: "POST", body: JSON.stringify({ data: { content: content.slice(0, MAX_COMMENT_CHARS), request_id: requestId } }) });
    },
  };
}

/** Outbox transport: posts the message as a comment on the Zip request named in `to`. */
export const zipTransport = (zip: Zip) => (msg: { to: string; subject: string; body: string }) => zip.comment(msg.to, `${msg.subject}\n\n${msg.body}`);
