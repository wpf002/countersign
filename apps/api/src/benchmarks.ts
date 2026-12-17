import { benchmarks, type ClosedCase, type FlaggedClause, type Tier as CoreTier } from "@countersign/core";
import type { User } from "./db.js";
import { HttpError, isReviewer, type Ctx } from "./service.js";
import { asSystem } from "./tenancy.js";

const DAY_MS = 86_400_000;
/** Findings a reviewer settled without changing the clause. RESOLVED means it was negotiated. */
const SIGNED_AS_WRITTEN = new Set(["ACCEPTED", "OVERRIDDEN", "EXCEPTION"]);

/** Reads closed cases and settled legal findings across every tenant that shares benchmarks. */
async function pooledRows(ctx: Ctx, tenantIds: string[]) {
  return asSystem(async () => {
    const requests = await ctx.db.vendorRequest.findMany({
      where: { tenantId: { in: tenantIds }, status: { in: ["APPROVED", "REJECTED"] }, closedAt: { not: null } },
      select: { tenantId: true, tier: true, submittedAt: true, closedAt: true },
    });
    const findings = await ctx.db.finding.findMany({
      where: { request: { tenantId: { in: tenantIds } }, category: "LEGAL", outcome: { not: "ACCEPTABLE" }, status: { not: "OPEN" }, supersededAt: null },
      select: { key: true, title: true, status: true, request: { select: { tenantId: true } } },
    });
    const cases: ClosedCase[] = requests.map((r) => ({ tenantId: r.tenantId, tier: r.tier as CoreTier, cycleDays: (r.closedAt!.getTime() - r.submittedAt.getTime()) / DAY_MS }));
    const clauses: FlaggedClause[] = findings.map((f) => ({ tenantId: f.request.tenantId, key: f.key, title: f.title, accepted: SIGNED_AS_WRITTEN.has(f.status) }));
    return { cases, clauses };
  });
}

export async function peerBenchmarks(ctx: Ctx, user: User) {
  if (!isReviewer(user)) throw new HttpError(403, "Reviewers only");
  const own = await ctx.db.tenant.findUniqueOrThrow({ where: { id: user.tenantId }, select: { shareBenchmarks: true } });
  const sharing = own.shareBenchmarks ? await asSystem(() => ctx.db.tenant.findMany({ where: { shareBenchmarks: true }, select: { id: true } })) : [];
  const tenantIds = [...new Set([user.tenantId, ...sharing.map((t) => t.id)])];
  const { cases, clauses } = await pooledRows(ctx, tenantIds);
  return { sharing: own.shareBenchmarks, ...benchmarks(user.tenantId, cases, clauses) };
}
