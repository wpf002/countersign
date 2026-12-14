import type { DataClass, EvidenceType, Intake, Reason, ReviewType, Tier } from "./types.js";

export const POLICY_VERSION = "2026.12-1";

export interface TierPolicy {
  version: string;
  fastLaneMaxSpendUsd: number;
  elevatedMinSpendUsd: number;
  financeReviewMinSpendUsd: number;
  /** SLA in hours per review, by tier */
  slaHours: Record<Tier, number>;
  /** months until reassessment */
  reassessMonths: Record<Tier, number>;
}

export const DEFAULT_POLICY: TierPolicy = {
  version: POLICY_VERSION,
  fastLaneMaxSpendUsd: 50_000,
  elevatedMinSpendUsd: 250_000,
  financeReviewMinSpendUsd: 100_000,
  slaHours: { FAST_LANE: 24, STANDARD: 72, ELEVATED: 120 },
  reassessMonths: { FAST_LANE: 36, STANDARD: 24, ELEVATED: 12 },
};

const PERSONAL: DataClass[] = ["PERSONAL", "SENSITIVE_PERSONAL", "CUSTOMER"];
const LOW_DATA: DataClass[] = ["NONE", "INTERNAL"];

export interface TierDecision {
  tier: Tier;
  policyVersion: string;
  reasons: Reason[];
  reviews: { type: ReviewType; depth: "LIGHT" | "FULL"; slaHours: number }[];
  requiredEvidence: EvidenceType[];
  reassessMonths: number;
}

function dataTypes(intake: Intake): DataClass[] {
  return intake.dataTypes.length ? intake.dataTypes : ["NONE"];
}

/**
 * Deterministic, explainable tiering. Every branch adds a reason with a rule id,
 * so the decision can be audited and replayed against the policy version.
 */
export function classify(intake: Intake, policy: TierPolicy = DEFAULT_POLICY): TierDecision {
  const reasons: Reason[] = [];
  const data = dataTypes(intake);
  const hasPersonal = data.some((d) => PERSONAL.includes(d));

  // ---- Elevated triggers (any one is enough)
  const elevated: Reason[] = [];
  if (intake.access === "PRODUCTION" || intake.access === "PRIVILEGED")
    elevated.push({ rule: "E1", text: `Vendor gets ${intake.access.toLowerCase()} access` });
  if (data.includes("SENSITIVE_PERSONAL"))
    elevated.push({ rule: "E2", text: "Handles sensitive personal data" });
  if (data.includes("CUSTOMER")) elevated.push({ rule: "E3", text: "Handles customer data" });
  if (intake.criticality === "HIGH") elevated.push({ rule: "E4", text: "Business-critical service" });
  if (intake.annualSpendUsd >= policy.elevatedMinSpendUsd)
    elevated.push({
      rule: "E5",
      text: `Annual spend $${intake.annualSpendUsd.toLocaleString("en-US")} is at or above $${policy.elevatedMinSpendUsd.toLocaleString("en-US")}`,
    });

  // ---- Fast Lane requires every condition
  const fastLaneBlockers: Reason[] = [];
  if (!data.every((d) => LOW_DATA.includes(d)))
    fastLaneBlockers.push({ rule: "F1", text: "Touches data above internal classification" });
  if (!(intake.access === "NONE" || intake.access === "SSO_USER"))
    fastLaneBlockers.push({ rule: "F2", text: "Needs integration or system access" });
  if (intake.criticality !== "LOW") fastLaneBlockers.push({ rule: "F3", text: "Criticality above low" });
  if (intake.annualSpendUsd >= policy.fastLaneMaxSpendUsd)
    fastLaneBlockers.push({
      rule: "F4",
      text: `Spend at or above Fast Lane cap of $${policy.fastLaneMaxSpendUsd.toLocaleString("en-US")}`,
    });
  if (intake.usesVendorPaper) fastLaneBlockers.push({ rule: "F5", text: "Contract is on vendor paper" });
  if (intake.offshoreDataProcessing) fastLaneBlockers.push({ rule: "F6", text: "Data processed offshore" });

  let tier: Tier;
  if (elevated.length) {
    tier = "ELEVATED";
    reasons.push(...elevated);
  } else if (!fastLaneBlockers.length) {
    tier = "FAST_LANE";
    reasons.push({ rule: "F0", text: "Meets every Fast Lane condition: low data, no system access, low criticality, under spend cap, our paper" });
  } else {
    tier = "STANDARD";
    reasons.push(...fastLaneBlockers);
  }

  const sla = policy.slaHours[tier];
  const reviews: TierDecision["reviews"] = [{ type: "PROCUREMENT", depth: tier === "FAST_LANE" ? "LIGHT" : "FULL", slaHours: sla }];

  // Legal: our paper on Fast Lane is pre-approved, so no legal task.
  if (tier !== "FAST_LANE") reviews.push({ type: "LEGAL", depth: "FULL", slaHours: sla });
  else reasons.push({ rule: "L0", text: "Our paper with no edits: legal pre-approved" });

  // Security
  if (tier === "FAST_LANE") {
    if (intake.access === "SSO_USER" || data.includes("INTERNAL"))
      reviews.push({ type: "SECURITY", depth: "LIGHT", slaHours: sla });
    else reasons.push({ rule: "S0", text: "No data and no access: security review skipped" });
  } else {
    reviews.push({ type: "SECURITY", depth: "FULL", slaHours: sla });
  }

  if (hasPersonal || intake.offshoreDataProcessing) {
    reviews.push({ type: "PRIVACY", depth: "FULL", slaHours: sla });
    reasons.push({ rule: "P1", text: hasPersonal ? "Personal data in scope: privacy review" : "Offshore processing: privacy review" });
  }
  if (intake.annualSpendUsd >= policy.financeReviewMinSpendUsd) {
    reviews.push({ type: "FINANCE", depth: "FULL", slaHours: sla });
    reasons.push({ rule: "FN1", text: "Spend over finance review threshold" });
  }
  if (tier === "ELEVATED") reviews.push({ type: "EXECUTIVE", depth: "FULL", slaHours: sla });

  const requiredEvidence: EvidenceType[] = [];
  if (tier === "FAST_LANE") {
    if (intake.access === "SSO_USER") requiredEvidence.push("QUESTIONNAIRE");
  } else {
    requiredEvidence.push("MSA", "SOC2", "QUESTIONNAIRE");
    if (hasPersonal) requiredEvidence.push("DPA");
    if (tier === "ELEVATED") requiredEvidence.push("PENTEST", "INSURANCE", "BCP");
  }

  return {
    tier,
    policyVersion: policy.version,
    reasons,
    reviews,
    requiredEvidence,
    reassessMonths: policy.reassessMonths[tier],
  };
}

/** Stable hash → [0,1). Used to pick Fast Lane cases for random secondary review. */
export function sampleBucket(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 2 ** 32;
}

export function selectedForSampling(id: string, rate: number): boolean {
  return sampleBucket(id) < rate;
}
