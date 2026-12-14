export const DATA_CLASSES = [
  "NONE",
  "INTERNAL",
  "CONFIDENTIAL",
  "PERSONAL",
  "SENSITIVE_PERSONAL",
  "CUSTOMER",
] as const;
export type DataClass = (typeof DATA_CLASSES)[number];

export const ACCESS_LEVELS = ["NONE", "SSO_USER", "API_INTEGRATION", "PRODUCTION", "PRIVILEGED"] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

export const CRITICALITIES = ["LOW", "MEDIUM", "HIGH"] as const;
export type Criticality = (typeof CRITICALITIES)[number];

export const CATEGORIES = ["SAAS", "PROFESSIONAL_SERVICES", "HARDWARE", "OTHER"] as const;
export type VendorCategory = (typeof CATEGORIES)[number];

export const TIERS = ["FAST_LANE", "STANDARD", "ELEVATED"] as const;
export type Tier = (typeof TIERS)[number];

export const REVIEW_TYPES = ["PROCUREMENT", "LEGAL", "SECURITY", "PRIVACY", "FINANCE", "EXECUTIVE"] as const;
export type ReviewType = (typeof REVIEW_TYPES)[number];

export const EVIDENCE_TYPES = [
  "MSA",
  "DPA",
  "SOC2",
  "ISO27001",
  "QUESTIONNAIRE",
  "PENTEST",
  "INSURANCE",
  "BCP",
  "BRIDGE_LETTER",
  "OTHER",
] as const;
export type EvidenceType = (typeof EVIDENCE_TYPES)[number];

export interface Intake {
  vendorName: string;
  vendorDomain?: string;
  serviceDescription: string;
  businessJustification: string;
  category: VendorCategory;
  annualSpendUsd: number;
  dataTypes: DataClass[];
  access: AccessLevel;
  criticality: Criticality;
  /** true when the vendor's paper (their MSA) is used instead of ours */
  usesVendorPaper: boolean;
  offshoreDataProcessing: boolean;
  /** a vendor already approved for a similar use exists */
  existingAlternative?: boolean;
}

export interface Reason {
  rule: string;
  text: string;
}

export interface Citation {
  start: number;
  end: number;
  quote: string;
}

export type Outcome = "ACCEPTABLE" | "FALLBACK" | "ESCALATE";
export type Severity = "INFO" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export interface Finding {
  key: string;
  category: "LEGAL" | "SECURITY" | "PRIVACY";
  title: string;
  outcome: Outcome;
  severity: Severity;
  rationale: string;
  citation: Citation | null;
  suggestion?: string;
  source: "RULE" | "AI";
  confidence: number;
}
