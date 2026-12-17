export type Role = "REQUESTER" | "PROCUREMENT" | "LEGAL" | "SECURITY" | "PRIVACY" | "FINANCE" | "EXECUTIVE" | "ADMIN";
export type Tier = "FAST_LANE" | "STANDARD" | "ELEVATED";
export type Outcome = "ACCEPTABLE" | "FALLBACK" | "ESCALATE";
export type TaskStatus = "QUEUED" | "ACTIVE" | "WAITING_VENDOR" | "DONE";

export interface Me { id: string; name: string; email: string; role: Role; organization: string }

export interface ListRow {
  id: string;
  reference: string;
  vendor: string;
  service: string;
  tier: Tier;
  status: string;
  submittedAt: string;
  closedAt: string | null;
  elapsedDays: number;
  vendorWaitDays: number;
  tasks: { type: string; status: TaskStatus; decision: string | null; overdue: boolean }[];
  openEscalations: number;
}

export interface Finding {
  id: string;
  key: string;
  category: "LEGAL" | "SECURITY" | "PRIVACY";
  title: string;
  outcome: Outcome;
  reviewerOutcome: Outcome | null;
  severity: string;
  rationale: string;
  citation: { start: number; end: number; quote: string } | null;
  suggestion: string | null;
  source: "RULE" | "AI" | "HUMAN";
  confidence: number;
  status: "OPEN" | "ACCEPTED" | "OVERRIDDEN" | "RESOLVED" | "EXCEPTION";
  resolutionNote: string | null;
  resolvedBy: string | null;
  documentId: string | null;
}

export interface Task {
  id: string;
  type: string;
  depth: string;
  status: TaskStatus;
  decision: string | null;
  note: string | null;
  minutes: number | null;
  slaDueAt: string;
  completedAt: string | null;
  reviewer: { name: string } | null;
}

export type ResidualRisk = "LOW" | "MODERATE" | "HIGH";

export interface RequestDetail {
  id: string;
  requesterId: string;
  reference: string;
  status: string;
  tier: Tier;
  policyVersion: string;
  sampled: boolean;
  submittedAt: string;
  closedAt: string | null;
  decisionNote: string | null;
  ticketNumber: string | null;
  zipRequestNumber: string | null;
  zipLink: string | null;
  ticketState: string | null;
  intake: {
    vendorName: string;
    serviceDescription: string;
    businessJustification: string;
    annualSpendUsd: number;
    dataTypes: string[];
    access: string;
    criticality: string;
    usesVendorPaper: boolean;
    offshoreDataProcessing: boolean;
    category: string;
  };
  vendor: { name: string; domain: string | null };
  requester: { name: string; email: string };
  reasons: { rule: string; text: string }[];
  requiredEvidence: string[];
  missingEvidence: string[];
  tasks: Task[];
  documents: { id: string; type: string; name: string; version: number; size: number; sha256: string; expiresAt: string | null; uploadedBy: string; fromVendor: boolean; current: boolean; createdAt: string }[];
  findings: Finding[];
  answers: { controlId: string; answer: string; comment: string | null }[];
  controls: { id: string; question: string }[];
  infoRequests: { id: string; taskType: string; message: string; response: string | null; askedBy: string; createdAt: string; respondedAt: string | null }[];
  exceptions: { id: string; title: string; rationale: string; compensatingControls: string; expiresAt: string; approvedBy: string; findingId: string | null }[];
  invites: { id: string; email: string; expiresAt: string; lastUsedAt: string | null; createdAt: string }[];
  audit: { id: string; actor: string; action: string; at: string; detail: unknown }[];
  gate: { ready: boolean; blockers: string[]; rejected: boolean };
  residualRisk: ResidualRisk;
  cycle: { elapsedMs: number; buckets: Record<"INTERNAL_QUEUE" | "ACTIVE_REVIEW" | "VENDOR_WAIT" | "APPROVAL_QUEUE", number> };
}

export type VendorStanding = "IN_REVIEW" | "CURRENT" | "DUE_SOON" | "OVERDUE" | "REJECTED" | "WITHDRAWN";

export interface VendorRow {
  id: string;
  name: string;
  domain: string | null;
  requestCount: number;
  latest: { id: string; reference: string; tier: Tier; status: string; closedAt: string | null };
  standing: VendorStanding;
  reassessBy: string | null;
  daysUntilReassess: number | null;
  nextEvidenceExpiry: string | null;
  renewal: { type: string; requestedAt: string } | null;
  signals: { status: "PASS" | "WARN" | "FAIL"; scannedAt: string } | null;
  residualRisk: ResidualRisk;
}
