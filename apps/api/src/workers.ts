import { encryptionKeys } from "./env.js";
import { DEFAULT_TENANT, deliverPending, transportsForTenant } from "./lib/delivery.js";
import { loadIntegrations } from "./lib/integration-config.js";
import { serviceNowClient, serviceNowFromEnv, syncTicketStates } from "./lib/servicenow.js";
import { zipClient, type Zip } from "./lib/zip.js";
import { renewalSweep } from "./renewals.js";
import { now, slaSweep, type Ctx } from "./service.js";
import { signalSweep } from "./signals.js";
import { asSystem, asTenant } from "./tenancy.js";
import { importZipRequests } from "./zip.js";

export interface WorkerOptions {
  zipFor?: (apiKey: string) => Zip;
}

/** Runs `work` once per organization, inside that organization's scope. One failure doesn't stop the rest. */
export async function forEachTenant(ctx: Ctx, work: (tenantId: string) => Promise<void>): Promise<{ tenantId: string; error: string }[]> {
  const tenants = await asSystem(() => ctx.db.tenant.findMany({ select: { id: true }, orderBy: { createdAt: "asc" } }));
  const failures: { tenantId: string; error: string }[] = [];
  for (const { id } of tenants) {
    await asTenant(id, () => work(id)).catch((e: Error) => failures.push({ tenantId: id, error: e.message }));
  }
  return failures;
}

/** Reminders, renewals, scans, Zip import and ServiceNow state sync for the current organization. */
export async function sweepTenant(ctx: Ctx, tenantId: string, options: WorkerOptions = {}) {
  await slaSweep(ctx);
  await renewalSweep(ctx);
  await signalSweep(ctx);
  const { integrations } = await loadIntegrations(ctx.db, encryptionKeys(ctx.env));
  if (integrations.ZIP) await importZipRequests(ctx, (options.zipFor ?? zipClient)(integrations.ZIP.secret), now(ctx));
  const own = integrations.SERVICENOW;
  const serviceNow = own ? serviceNowClient({ ...own.settings, password: own.secret }) : tenantId === DEFAULT_TENANT ? serviceNowFromEnv(ctx.env) : null;
  if (serviceNow) await syncTicketStates(ctx.db, serviceNow, now(ctx));
}

/** Sends the current organization's due Outbox messages through its own transports. */
export async function deliverTenant(ctx: Ctx, tenantId: string, options: WorkerOptions = {}) {
  const { integrations } = await loadIntegrations(ctx.db, encryptionKeys(ctx.env));
  return deliverPending(ctx.db, transportsForTenant(ctx.env, ctx.db, tenantId, integrations, options.zipFor));
}
