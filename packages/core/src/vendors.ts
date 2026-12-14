import { reassessDate } from "./approval.js";

export type RequestOutcome = "IN_REVIEW" | "APPROVED" | "REJECTED" | "WITHDRAWN";
export type VendorStanding = "IN_REVIEW" | "CURRENT" | "DUE_SOON" | "OVERDUE" | "REJECTED" | "WITHDRAWN";

export const REASSESS_WARNING_DAYS = 60;
const DAY_MS = 86_400_000;

export interface VendorRequestRecord {
  status: RequestOutcome;
  submittedAt: Date;
  closedAt: Date | null;
  reassessMonths: number;
  exceptionExpiries: Date[];
  evidenceExpiries: Date[];
}

export interface VendorPosture {
  standing: VendorStanding;
  reassessBy: Date | null;
  nextEvidenceExpiry: Date | null;
  daysUntilReassess: number | null;
}

const latestFirst = (a: VendorRequestRecord, b: VendorRequestRecord) => b.submittedAt.getTime() - a.submittedAt.getTime();

/** Standing comes from the most recent request; an approved vendor ages into Due Soon and then Overdue. */
export function vendorPosture(requests: VendorRequestRecord[], now: Date): VendorPosture | null {
  const latest = [...requests].sort(latestFirst)[0];
  if (!latest) return null;
  const futureEvidence = latest.evidenceExpiries.filter((d) => d >= now).sort((a, b) => a.getTime() - b.getTime());
  const nextEvidenceExpiry = futureEvidence[0] ?? null;

  if (latest.status !== "APPROVED") {
    return { standing: latest.status, reassessBy: null, nextEvidenceExpiry, daysUntilReassess: null };
  }
  const reassessBy = reassessDate(latest.closedAt ?? latest.submittedAt, latest.reassessMonths, latest.exceptionExpiries);
  const daysUntilReassess = Math.floor((reassessBy.getTime() - now.getTime()) / DAY_MS);
  const standing: VendorStanding = daysUntilReassess < 0 ? "OVERDUE" : daysUntilReassess <= REASSESS_WARNING_DAYS ? "DUE_SOON" : "CURRENT";
  return { standing, reassessBy, nextEvidenceExpiry, daysUntilReassess };
}
