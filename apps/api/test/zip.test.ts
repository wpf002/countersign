import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createDb } from "../src/db.js";
import { loadEnv } from "../src/env.js";
import { transportsForTenant } from "../src/lib/delivery.js";
import { zipClient } from "../src/lib/zip.js";
import { asTenant } from "../src/tenancy.js";
import { createTenant } from "../src/tenants.js";
import { deliverTenant, sweepTenant } from "../src/workers.js";
import { sessionCache } from "./helpers.js";

const env = loadEnv({ NODE_ENV: "test" });
const db = createDb(env.DATABASE_URL);
const stamp = Date.now();
const domain = `zipco-${stamp}.example`;
const adminEmail = `admin@${domain}`;
const API_KEY = "zip-test-key-0001";

/** Stand-in for Zip's API: one open security review, and a comments endpoint that records what it gets. */
const comments: { content: string; request_id: string }[] = [];
const seen: { key: string | undefined; version: string | undefined; query: URLSearchParams }[] = [];
const readJson = async (req: IncomingMessage) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return JSON.parse(raw) as { data: { content: string; request_id: string } };
};
const zipServer = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://local");
  seen.push({ key: req.headers["zip-api-key"] as string | undefined, version: req.headers["zip-api-version"] as string | undefined, query: url.searchParams });
  if (req.headers["zip-api-key"] !== API_KEY) return res.writeHead(401).end();
  if (req.method === "GET" && url.pathname === "/requests") {
    const list = url.searchParams.get("request_type") === "SECURITY_REVIEW" ? [{ id: `zr-${stamp}`, request_number: 1042, name: "Acme Analytics security review", description: "Product analytics on our web app", vendor: { name: `Acme Analytics ${stamp}` }, requester: { email: adminEmail }, request_link: `https://app.ziphq.com/requests/zr-${stamp}` }] : [];
    return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ list, next_page_token: null }));
  }
  if (req.method === "POST" && url.pathname === "/comments") {
    comments.push((await readJson(req)).data);
    return res.writeHead(201, { "content-type": "application/json" }).end("{}");
  }
  res.writeHead(404).end();
});

let app: Awaited<ReturnType<typeof buildApp>>["app"];
let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
let zipFor: (key: string) => ReturnType<typeof zipClient>;
let tenantId: string;
const login = sessionCache(() => app, env.WEB_ORIGIN);

beforeAll(async () => {
  await new Promise<void>((resolve) => zipServer.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(zipServer.address() as AddressInfo).port}`;
  zipFor = (key) => zipClient(key, base);
  ({ app, ctx } = await buildApp({ db, env, scanDomain: async () => ({ tlsDaysLeft: 200, tlsError: null, hsts: true, spf: true, dmarcPolicy: "reject" }) }));
  const { tenant } = await createTenant(db, { slug: `zipco-${stamp}`, name: "Zipco", domains: [domain], adminEmail, adminName: "Zoe Admin" });
  tenantId = tenant.id;
  await db.user.create({ data: { email: `buyer@${domain}`, name: "Bo Buyer", role: "PROCUREMENT", tenantId } });
});
afterAll(async () => {
  zipServer.close();
  await app.close();
  await db.$disconnect();
});

describe("Zip sync", () => {
  it("stores the API key sealed and never returns it", async () => {
    const admin = await login(adminEmail);
    const saved = await app.inject({ method: "PUT", url: "/api/tenant/integrations/ZIP", payload: { settings: {}, secret: API_KEY }, headers: admin });
    expect(saved.statusCode).toBe(200);
    expect(JSON.stringify(saved.json())).not.toContain(API_KEY);
    const row = await db.integration.findFirstOrThrow({ where: { tenantId, kind: "ZIP" } });
    expect(row.secret).not.toContain(API_KEY);
    const buyer = await login(`buyer@${domain}`);
    expect((await app.inject({ method: "GET", url: "/api/tenant/integrations", headers: buyer })).statusCode).toBe(403);
  });

  it("opens one review per Zip security review, assuming the riskiest intake", async () => {
    await asTenant(tenantId, () => sweepTenant(ctx, tenantId, { zipFor }));
    await asTenant(tenantId, () => sweepTenant(ctx, tenantId, { zipFor }));
    const imported = await db.vendorRequest.findMany({ where: { tenantId, zipRequestId: `zr-${stamp}` }, include: { requester: true } });
    expect(imported).toHaveLength(1);
    expect(imported[0]).toMatchObject({ zipRequestNumber: "1042", tier: "ELEVATED", zipLink: `https://app.ziphq.com/requests/zr-${stamp}` });
    expect(imported[0]!.requester.email).toBe(adminEmail);
    expect(seen.at(-1)).toMatchObject({ key: API_KEY, version: "2024-06-06" });
    expect(seen.at(-1)!.query.get("status")).toBe("1");
    expect((await db.integration.findFirstOrThrow({ where: { tenantId, kind: "ZIP" } })).lastSyncAt).not.toBeNull();
  });

  it("posts the decision back to the Zip request as a comment", async () => {
    const request = await db.vendorRequest.findFirstOrThrow({ where: { tenantId, zipRequestId: `zr-${stamp}` } });
    const buyer = await login(`buyer@${domain}`);
    const decided = await app.inject({ method: "POST", url: `/api/requests/${request.id}/decision`, payload: { decision: "REJECTED", note: "Stores customer data in an unreviewed region." }, headers: buyer });
    expect(decided.statusCode).toBe(200);
    await asTenant(tenantId, () => deliverTenant(ctx, tenantId, { zipFor }));
    expect(comments).toEqual([{ request_id: `zr-${stamp}`, content: expect.stringMatching(/Rejected[\s\S]*unreviewed region/) }]);
  });

  it("keeps the deployment's Slack and tickets for the default organization only", () => {
    const deployment = loadEnv({ NODE_ENV: "test", SLACK_WEBHOOK_URL: "https://hooks.slack.com/services/T/B/x", TICKET_WEBHOOK_URL: "https://tickets.example/hook" });
    expect(Object.keys(transportsForTenant(deployment, db, "default", {})).sort()).toEqual(["SLACK", "TICKET"]);
    expect(Object.keys(transportsForTenant(deployment, db, tenantId, {}))).toEqual([]);
    expect(Object.keys(transportsForTenant(deployment, db, tenantId, { SLACK: { settings: {}, secret: "https://hooks.slack.com/services/T/B/own" } }))).toEqual(["SLACK"]);
  });
});
