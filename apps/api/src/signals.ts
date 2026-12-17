import { domainSignals, worstSignal, type DomainSignal, type SignalStatus } from "@countersign/core";
import type { User } from "./db.js";
import { UnscannableDomain, scanDomain } from "./lib/domain-scan.js";
import { notify } from "./lib/notify.js";
import { HttpError, actorLabel, audit, isReviewer, now, type Ctx } from "./service.js";

/** Approved vendors are rescanned once this much time has passed since their last scan. */
const RESCAN_AFTER_MS = 7 * 86_400_000;
const RANK: Record<SignalStatus, number> = { PASS: 0, WARN: 1, FAIL: 2 };

async function recordScan(ctx: Ctx, vendor: { id: string; name: string; domain: string }) {
  const probe = ctx.scanDomain ?? scanDomain;
  const previous = await ctx.db.vendorScan.findFirst({ where: { vendorId: vendor.id }, orderBy: { scannedAt: "desc" } });
  let signals: DomainSignal[] = [];
  let error: string | null = null;
  try {
    signals = domainSignals(await probe(vendor.domain));
  } catch (e) {
    if (e instanceof UnscannableDomain) throw new HttpError(422, e.message);
    error = (e as Error).message;
  }
  const status: SignalStatus = error ? "FAIL" : worstSignal(signals);
  const scan = await ctx.db.vendorScan.create({ data: { vendorId: vendor.id, domain: vendor.domain, status, signals: signals as never, error, scannedAt: now(ctx) } });
  if (previous && RANK[status] > RANK[previous.status]) {
    const failing = signals.filter((s) => s.status !== "PASS").map((s) => `${s.label}: ${s.detail}`);
    await notify(ctx.db, { channel: "SLACK", to: "#vendor-security", subject: `${vendor.name}: outside-in signals went from ${previous.status} to ${status}`, body: (error ? [error] : failing).join("\n") });
  }
  return scan;
}

function scanView(scan: { status: SignalStatus; signals: unknown; error: string | null; domain: string; scannedAt: Date }) {
  return { domain: scan.domain, status: scan.status, signals: scan.signals as DomainSignal[], error: scan.error, scannedAt: scan.scannedAt };
}

export async function scanVendor(ctx: Ctx, user: User, vendorId: string) {
  if (!isReviewer(user)) throw new HttpError(403, "Reviewers only");
  const vendor = await ctx.db.vendor.findUnique({ where: { id: vendorId } });
  if (!vendor) throw new HttpError(404, "Vendor not found");
  if (!vendor.domain) throw new HttpError(400, "Vendor has no domain to scan");
  const scan = await recordScan(ctx, { id: vendor.id, name: vendor.name, domain: vendor.domain });
  await audit(ctx, null, actorLabel(user), "vendor.scanned", { vendorId, status: scan.status });
  return scanView(scan);
}

export async function latestScan(ctx: Ctx, user: User, vendorId: string) {
  if (!isReviewer(user)) throw new HttpError(403, "Reviewers only");
  const scan = await ctx.db.vendorScan.findFirst({ where: { vendorId }, orderBy: { scannedAt: "desc" } });
  return scan ? scanView(scan) : null;
}

/** Rescans approved vendors whose last scan is stale; one vendor's failure is recorded and the rest continue. */
export async function signalSweep(ctx: Ctx): Promise<number> {
  const cutoff = new Date(now(ctx).getTime() - RESCAN_AFTER_MS);
  const vendors = await ctx.db.vendor.findMany({
    where: { domain: { not: null }, requests: { some: { status: "APPROVED" } }, NOT: { scans: { some: { scannedAt: { gte: cutoff } } } } },
  });
  let scanned = 0;
  for (const v of vendors) {
    try {
      await recordScan(ctx, { id: v.id, name: v.name, domain: v.domain! });
      scanned++;
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      await ctx.db.vendorScan.create({ data: { vendorId: v.id, domain: v.domain!, status: "FAIL", signals: [], error: e.message, scannedAt: now(ctx) } });
    }
  }
  return scanned;
}
