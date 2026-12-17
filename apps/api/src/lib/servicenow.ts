import { z } from "zod";
import type { Db } from "../db.js";
import type { Env } from "../env.js";

const REQUEST_TIMEOUT_MS = 10_000;
/** Task states ServiceNow treats as finished; once reached the record is no longer polled. */
const CLOSED_STATES = ["Closed Complete", "Closed Incomplete", "Closed Skipped", "Cancelled"];
const SYNC_BATCH = 50;

const recordSchema = z.object({ result: z.object({ sys_id: z.string().min(1), number: z.string(), state: z.string() }) });

const payloadSchema = z.object({ fields: z.object({ summary: z.string(), description: z.string() }), countersign: z.object({ requestId: z.string(), reference: z.string() }) });
export type TicketPayload = z.infer<typeof payloadSchema>;

export interface ServiceNow {
  create(payload: TicketPayload): Promise<{ sysId: string; number: string; state: string }>;
  state(sysId: string): Promise<string>;
}

export interface ServiceNowConfig {
  url: string;
  user: string;
  password: string;
  table: string;
}

export function serviceNowFromEnv(env: Env): ServiceNow | null {
  if (!env.SERVICENOW_URL || !env.SERVICENOW_USER || !env.SERVICENOW_PASSWORD) return null;
  return serviceNowClient({ url: env.SERVICENOW_URL, user: env.SERVICENOW_USER, password: env.SERVICENOW_PASSWORD, table: env.SERVICENOW_TABLE });
}

/** `beforeCall` runs ahead of every request, so an organization's own URL is re-checked each time. */
export function serviceNowClient(config: ServiceNowConfig, beforeCall: () => Promise<unknown> = async () => undefined): ServiceNow {
  const table = new URL(`/api/now/table/${config.table}`, config.url).toString();
  const headers = {
    accept: "application/json",
    "content-type": "application/json",
    authorization: `Basic ${Buffer.from(`${config.user}:${config.password}`).toString("base64")}`,
  };
  const call = async (url: string, init: RequestInit) => {
    await beforeCall();
    const res = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`ServiceNow HTTP ${res.status}`);
    return recordSchema.parse(await res.json()).result;
  };
  return {
    async create(payload) {
      const body = { short_description: payload.fields.summary, description: payload.fields.description, correlation_id: payload.countersign.reference, correlation_display: "Countersign" };
      const record = await call(`${table}?sysparm_display_value=true&sysparm_fields=sys_id,number,state`, { method: "POST", body: JSON.stringify(body) });
      return { sysId: record.sys_id, number: record.number, state: record.state };
    },
    async state(sysId) {
      return (await call(`${table}/${encodeURIComponent(sysId)}?sysparm_display_value=true&sysparm_fields=sys_id,number,state`, { method: "GET" })).state;
    },
  };
}

/** Ticket transport: opens the ServiceNow record and links it to the approved request. */
export function serviceNowTransport(db: Db, client: ServiceNow) {
  return async (msg: { payload: unknown }) => {
    const payload = payloadSchema.parse(msg.payload);
    const request = await db.vendorRequest.findUnique({ where: { id: payload.countersign.requestId }, select: { ticketSysId: true } });
    if (request?.ticketSysId) return;
    const record = await client.create(payload);
    await db.vendorRequest.update({ where: { id: payload.countersign.requestId }, data: { ticketSysId: record.sysId, ticketNumber: record.number, ticketState: record.state, ticketSyncedAt: new Date() } });
  };
}

/** Pulls the current state of open onboarding records back onto their requests; one failed record doesn't stop the rest. */
export async function syncTicketStates(db: Db, client: ServiceNow, now = new Date()): Promise<{ changed: number; failed: string[] }> {
  const open = await db.vendorRequest.findMany({
    where: { ticketSysId: { not: null }, OR: [{ ticketState: null }, { ticketState: { notIn: CLOSED_STATES } }] },
    select: { id: true, ticketSysId: true, ticketState: true },
    orderBy: { ticketSyncedAt: "asc" },
    take: SYNC_BATCH,
  });
  let changed = 0;
  const failed: string[] = [];
  for (const r of open) {
    const state = await client.state(r.ticketSysId!).catch((e: Error) => {
      failed.push(`${r.ticketSysId}: ${e.message}`);
      return null;
    });
    if (state === null) continue;
    if (state !== r.ticketState) changed++;
    await db.vendorRequest.update({ where: { id: r.id }, data: { ticketState: state, ticketSyncedAt: now } });
  }
  return { changed, failed };
}
