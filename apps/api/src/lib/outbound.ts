import { lookup } from "node:dns/promises";
import { isPrivateAddress } from "@countersign/core";

export class UnsafeUrl extends Error {}

/**
 * Admin-entered URLs are fetched by the server, so each one must be https and resolve to a public
 * address. Outside production, http to a local test server is allowed.
 */
export async function assertPublicUrl(raw: string, production: boolean): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrl("Enter a full URL starting with https://");
  }
  if (url.username || url.password) throw new UnsafeUrl("Put credentials in their own fields, not in the URL");
  if (!production && url.protocol === "http:") return url;
  if (url.protocol !== "https:") throw new UnsafeUrl("The URL must use https");
  const found = await lookup(url.hostname, { verbatim: true }).catch((e: NodeJS.ErrnoException) => {
    throw new UnsafeUrl(e.code === "ENOTFOUND" ? `${url.hostname} has no DNS address` : `DNS lookup failed for ${url.hostname}`);
  });
  if (isPrivateAddress(found.address)) throw new UnsafeUrl(`${url.hostname} resolves to a private address`);
  return url;
}
