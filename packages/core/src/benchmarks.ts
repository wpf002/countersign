import { median } from "./metrics.js";
import type { Tier } from "./types.js";

/** A peer figure is shown only when at least this many other tenants contribute to it. */
export const MIN_PEER_TENANTS = 3;

export interface ClosedCase {
  tenantId: string;
  tier: Tier;
  cycleDays: number;
}

export interface FlaggedClause {
  tenantId: string;
  key: string;
  title: string;
  /** true when the clause was signed as written (accepted, overridden or excepted); false when negotiated out */
  accepted: boolean;
}

export interface Comparison {
  yours: number | null;
  peers: number | null;
  peerTenants: number;
}

function compare(tenantId: string, rows: { tenantId: string; value: number }[], summarize: (values: number[]) => number | null): Comparison {
  const own = rows.filter((r) => r.tenantId === tenantId).map((r) => r.value);
  const others = rows.filter((r) => r.tenantId !== tenantId);
  const peerTenants = new Set(others.map((r) => r.tenantId)).size;
  return {
    yours: own.length ? summarize(own) : null,
    peers: peerTenants >= MIN_PEER_TENANTS ? summarize(others.map((r) => r.value)) : null,
    peerTenants,
  };
}

const share = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

export interface Benchmarks {
  cycleDaysByTier: Record<Tier, Comparison>;
  clauseAcceptance: ({ key: string; title: string } & Comparison)[];
}

/** Own median cycle time and clause acceptance next to the pooled figure for other tenants. */
export function benchmarks(tenantId: string, cases: ClosedCase[], clauses: FlaggedClause[]): Benchmarks {
  const tiers: Tier[] = ["FAST_LANE", "STANDARD", "ELEVATED"];
  const cycleDaysByTier = Object.fromEntries(
    tiers.map((tier) => [tier, compare(tenantId, cases.filter((c) => c.tier === tier).map((c) => ({ tenantId: c.tenantId, value: c.cycleDays })), median)]),
  ) as Record<Tier, Comparison>;
  const keys = [...new Map(clauses.map((c) => [c.key, c.title])).entries()].sort(([a], [b]) => a.localeCompare(b));
  const clauseAcceptance = keys.map(([key, title]) => ({ key, title, ...compare(tenantId, clauses.filter((c) => c.key === key).map((c) => ({ tenantId: c.tenantId, value: c.accepted ? 1 : 0 })), share) }));
  return { cycleDaysByTier, clauseAcceptance };
}
