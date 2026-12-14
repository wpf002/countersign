import type { Intake, Outcome, Reason, ReviewType, Severity, Tier } from "./types.js";

export type TaskDecision = "APPROVED" | "APPROVED_WITH_CONDITIONS" | "REJECTED";
export type FindingStatus = "OPEN" | "ACCEPTED" | "OVERRIDDEN" | "RESOLVED" | "EXCEPTION";

export interface GateTask {
  type: ReviewType;
  status: "QUEUED" | "ACTIVE" | "WAITING_VENDOR" | "DONE";
  decision?: TaskDecision | null;
}
export interface GateFinding {
  key: string;
  title: string;
  outcome: Outcome;
  severity: Severity;
  status: FindingStatus;
}

export interface Gate {
  ready: boolean;
  blockers: string[];
  rejected: boolean;
}

/**
 * Final approval is allowed only when every review is done and approved, and every
 * escalation has been resolved, accepted with rationale, or covered by an exception.
 */
export function approvalGate(tasks: GateTask[], findings: GateFinding[]): Gate {
  const blockers: string[] = [];
  let rejected = false;
  for (const t of tasks) {
    if (t.status !== "DONE") blockers.push(`${label(t.type)} review is ${t.status.toLowerCase().replace("_", " ")}`);
    else if (t.decision === "REJECTED") {
      rejected = true;
      blockers.push(`${label(t.type)} rejected`);
    }
  }
  for (const f of findings) {
    if (f.outcome === "ESCALATE" && f.status === "OPEN") blockers.push(`Open escalation: ${f.title}`);
  }
  return { ready: blockers.length === 0, blockers, rejected };
}

/** Executive sign-off waits for every other review. */
export function canComplete(type: ReviewType, tasks: GateTask[]): { ok: boolean; reason?: string } {
  if (type !== "EXECUTIVE") return { ok: true };
  const pending = tasks.filter((t) => t.type !== "EXECUTIVE" && t.status !== "DONE");
  return pending.length
    ? { ok: false, reason: `Waiting on ${pending.map((t) => label(t.type)).join(", ")}` }
    : { ok: true };
}

export function label(t: ReviewType): string {
  return t.charAt(0) + t.slice(1).toLowerCase();
}

export type ResidualRisk = "LOW" | "MODERATE" | "HIGH";

export function residualRisk(tier: Tier, findings: GateFinding[], exceptionCount: number): ResidualRisk {
  const accepted = findings.filter((f) => f.outcome === "ESCALATE" && (f.status === "ACCEPTED" || f.status === "EXCEPTION"));
  const critical = accepted.some((f) => f.severity === "CRITICAL");
  if (critical || (tier === "ELEVATED" && accepted.length + exceptionCount >= 2)) return "HIGH";
  if (accepted.length || exceptionCount || tier === "ELEVATED") return "MODERATE";
  return "LOW";
}

export interface PackageInput {
  caseId: string;
  reference: string;
  intake: Intake;
  requester: string;
  tier: Tier;
  policyVersion: string;
  playbookVersion: string;
  reasons: Reason[];
  sampledForSecondReview: boolean;
  reviews: { type: ReviewType; reviewer: string | null; decision: TaskDecision | null; note: string | null; completedAt: string | null; minutes: number | null }[];
  findings: (GateFinding & { category: string; rationale: string; resolutionNote: string | null; quote: string | null; source: string })[];
  exceptions: { title: string; rationale: string; compensatingControls: string; approvedBy: string; expiresAt: string }[];
  evidence: { type: string; name: string; version: number; sha256: string; expiresAt: string | null }[];
  decision: { status: "APPROVED" | "REJECTED" | "PENDING"; by: string | null; at: string | null };
  reassessMonths: number;
  cycle: { elapsedDays: number; activeDays: number; queueDays: number; vendorWaitDays: number; approvalQueueDays: number };
}

export interface ApprovalPackage extends PackageInput {
  residualRisk: ResidualRisk;
  reassessBy: string | null;
  summary: { legal: Record<Outcome, number>; security: Record<Outcome, number>; openEscalations: number };
  generatedAt: string;
}

/** The earlier of the tier's reassessment interval and the first exception expiry. */
export function reassessDate(decidedAt: Date, reassessMonths: number, exceptionExpiries: Date[]): Date {
  const due = new Date(decidedAt);
  due.setUTCMonth(due.getUTCMonth() + reassessMonths);
  const firstException = [...exceptionExpiries].sort((a, b) => a.getTime() - b.getTime())[0];
  return firstException && firstException < due ? firstException : due;
}

export function buildPackage(input: PackageInput, now = new Date()): ApprovalPackage {
  const count = (cat: string[]) => {
    const out: Record<Outcome, number> = { ACCEPTABLE: 0, FALLBACK: 0, ESCALATE: 0 };
    input.findings.filter((f) => cat.includes(f.category)).forEach((f) => out[f.outcome]++);
    return out;
  };
  const reassessBy =
    input.decision.status === "APPROVED" && input.decision.at
      ? reassessDate(new Date(input.decision.at), input.reassessMonths, input.exceptions.map((e) => new Date(e.expiresAt))).toISOString().slice(0, 10)
      : null;
  return {
    ...input,
    residualRisk: residualRisk(input.tier, input.findings, input.exceptions.length),
    reassessBy,
    summary: {
      legal: count(["LEGAL", "PRIVACY"]),
      security: count(["SECURITY"]),
      openEscalations: input.findings.filter((f) => f.outcome === "ESCALATE" && f.status === "OPEN").length,
    },
    generatedAt: now.toISOString(),
  };
}

const TIER_LABEL: Record<Tier, string> = { FAST_LANE: "Fast Lane", STANDARD: "Standard", ELEVATED: "Elevated" };
const usd = (n: number) => `$${n.toLocaleString("en-US")}`;
const md = (s: string) => s.replace(/([|*_`\\])/g, "\\$1").replace(/\n/g, " ");

export function packageMarkdown(p: ApprovalPackage): string {
  const L: string[] = [];
  L.push(`# Approval Package: ${md(p.intake.vendorName)}`, "");
  L.push(`**Reference:** ${p.reference}  `, `**Decision:** ${p.decision.status}${p.decision.by ? ` by ${md(p.decision.by)}` : ""}${p.decision.at ? ` on ${p.decision.at.slice(0, 10)}` : ""}  `);
  L.push(`**Tier:** ${TIER_LABEL[p.tier]} (policy ${p.policyVersion})  `, `**Residual risk:** ${p.residualRisk}  `);
  if (p.reassessBy) L.push(`**Reassess by:** ${p.reassessBy}  `);
  L.push("", "## Why We Need It", md(p.intake.businessJustification), "", `**Service:** ${md(p.intake.serviceDescription)}  `, `**Requester:** ${md(p.requester)}  `, `**Annual spend:** ${usd(p.intake.annualSpendUsd)}`, "");
  L.push("## Data and Access", `- Data: ${p.intake.dataTypes.join(", ") || "NONE"}`, `- Access: ${p.intake.access}`, `- Criticality: ${p.intake.criticality}`, `- Contract paper: ${p.intake.usesVendorPaper ? "Vendor" : "Ours"}`, `- Offshore processing: ${p.intake.offshoreDataProcessing ? "Yes" : "No"}`, "");
  L.push("## Tier Reasons", ...p.reasons.map((r) => `- [${r.rule}] ${md(r.text)}`));
  if (p.sampledForSecondReview) L.push("- Selected for random secondary review");
  L.push("", "## Reviews", "| Review | Reviewer | Decision | Minutes | Note |", "|---|---|---|---|---|");
  for (const r of p.reviews) L.push(`| ${label(r.type)} | ${md(r.reviewer ?? "-")} | ${r.decision ?? "-"} | ${r.minutes ?? "-"} | ${md(r.note ?? "")} |`);
  const flagged = p.findings.filter((f) => f.outcome !== "ACCEPTABLE");
  L.push("", `## Findings (${flagged.length} flagged of ${p.findings.length})`, "| Finding | Category | Outcome | Severity | Status | Resolution |", "|---|---|---|---|---|---|");
  for (const f of flagged) L.push(`| ${md(f.title)} | ${f.category} | ${f.outcome} | ${f.severity} | ${f.status} | ${md(f.resolutionNote ?? "")} |`);
  if (p.exceptions.length) {
    L.push("", "## Exceptions and Risk Acceptance", "| Exception | Compensating Controls | Approved By | Expires |", "|---|---|---|---|");
    for (const e of p.exceptions) L.push(`| ${md(e.title)}: ${md(e.rationale)} | ${md(e.compensatingControls)} | ${md(e.approvedBy)} | ${e.expiresAt.slice(0, 10)} |`);
  }
  L.push("", "## Evidence", "| Type | File | Version | SHA-256 | Expires |", "|---|---|---|---|---|");
  for (const e of p.evidence) L.push(`| ${e.type} | ${md(e.name)} | v${e.version} | \`${e.sha256.slice(0, 12)}\` | ${e.expiresAt?.slice(0, 10) ?? "-"} |`);
  const c = p.cycle;
  L.push("", "## Cycle Time", `Elapsed ${c.elapsedDays.toFixed(1)} days: active review ${c.activeDays.toFixed(1)}, internal queue ${c.queueDays.toFixed(1)}, vendor wait ${c.vendorWaitDays.toFixed(1)}, final approval queue ${c.approvalQueueDays.toFixed(1)}.`);
  L.push("", `_Generated ${p.generatedAt} · playbook ${p.playbookVersion} · AI findings are recommendations; every decision above was made by a named reviewer._`);
  return L.join("\n");
}
