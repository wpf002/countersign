import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/db.js";
import { loadEnv } from "../src/env.js";
import { deliverPending, transportsFromEnv } from "../src/lib/delivery.js";
import { serviceNowFromEnv, syncTicketStates } from "../src/lib/servicenow.js";

const env = loadEnv({ NODE_ENV: "test" });
const db = createDb(env.DATABASE_URL);

/** Minimal stand-in for the ServiceNow Table API: create and read one table, basic auth. */
const records = new Map<string, { number: string; state: string; body: Record<string, string> }>();
const seenAuth: string[] = [];
const readBody = async (req: IncomingMessage) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return raw ? (JSON.parse(raw) as Record<string, string>) : {};
};
const server = createServer(async (req, res) => {
  seenAuth.push(req.headers.authorization ?? "");
  const url = new URL(req.url ?? "/", "http://local");
  const match = /^\/api\/now\/table\/sc_task(?:\/(\w+))?$/.exec(url.pathname);
  if (!match) return res.writeHead(404).end();
  if (req.method === "POST") {
    const sysId = `sys${records.size + 1}`;
    records.set(sysId, { number: `SCTASK00${records.size + 1}`, state: "Open", body: await readBody(req) });
    const r = records.get(sysId)!;
    return res.writeHead(201, { "content-type": "application/json" }).end(JSON.stringify({ result: { sys_id: sysId, number: r.number, state: r.state } }));
  }
  const r = records.get(match[1] ?? "");
  if (!r) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ result: { sys_id: match[1], number: r.number, state: r.state } }));
});

let snEnv: ReturnType<typeof loadEnv>;
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  snEnv = loadEnv({ NODE_ENV: "test", SERVICENOW_URL: `http://127.0.0.1:${port}`, SERVICENOW_USER: "svc", SERVICENOW_PASSWORD: "test-only" });
});
afterAll(async () => {
  server.close();
  await db.$disconnect();
});

describe("ServiceNow sync", () => {
  it("needs credentials alongside the instance URL", () => {
    expect(() => loadEnv({ NODE_ENV: "test", SERVICENOW_URL: "https://acme.service-now.com" })).toThrow(/SERVICENOW_USER/);
  });

  it("opens one record per approved request, links it, and pulls state changes back", async () => {
    const requester = await db.user.findFirstOrThrow();
    const vendor = await db.vendor.create({ data: { name: `ServiceNow Vendor ${Date.now()}` } });
    const request = await db.vendorRequest.create({ data: { vendorId: vendor.id, requesterId: requester.id, intake: {}, tier: "STANDARD", policyVersion: "test", reasons: [], reassessMonths: 12, status: "APPROVED" } });
    const payload = { fields: { summary: `Onboard ${vendor.name}`, description: "Tier: STANDARD" }, countersign: { requestId: request.id, reference: "CS-TEST" } };
    const to = `servicenow-test-${Date.now()}`;
    await db.outbox.createMany({ data: [0, 1].map(() => ({ channel: "TICKET" as const, to, subject: "Onboard", body: "b", payload })) });

    const transports = transportsFromEnv(snEnv, db);
    await db.outbox.updateMany({ where: { channel: "TICKET", sentAt: null, NOT: { to } }, data: { sentAt: new Date() } });
    expect(await deliverPending(db, { TICKET: transports.TICKET! })).toEqual({ sent: 2, failed: 0 });

    expect(records.size).toBe(1);
    const [sysId, record] = [...records.entries()][0]!;
    expect(record.body).toMatchObject({ short_description: `Onboard ${vendor.name}`, correlation_id: "CS-TEST" });
    expect(seenAuth[0]).toBe(`Basic ${Buffer.from("svc:test-only").toString("base64")}`);
    expect(await db.vendorRequest.findUniqueOrThrow({ where: { id: request.id } })).toMatchObject({ ticketSysId: sysId, ticketNumber: "SCTASK001", ticketState: "Open" });

    record.state = "Closed Complete";
    expect((await syncTicketStates(db, serviceNowFromEnv(snEnv)!)).changed).toBeGreaterThanOrEqual(1);
    expect((await db.vendorRequest.findUniqueOrThrow({ where: { id: request.id } })).ticketState).toBe("Closed Complete");
  });
});
