export const DEFAULT_PLAYBOOK_VERSION = "msa-playbook-2026.12-1";

export interface ClauseDef {
  key: string;
  title: string;
  preferred: string;
  fallback: string;
  unacceptable: string;
  suggestion: string;
  /** disabled clauses produce no findings and are left out of the AI prompt */
  enabled: boolean;
}

/** Numbers the rule engine compares contract terms against. */
export interface PlaybookLimits {
  liabilityCapMonths: number;
  liabilityCapDollars: number;
  breachNoticeHours: number;
  breachNoticeMaxHours: number;
  terminationNoticeDays: number;
  renewalNoticeDays: number;
  renewalNoticeMaxDays: number;
  confidentialityYears: number;
  cyberCoverage: number;
  cyberCoverageMin: number;
  uptimePercent: number;
  uptimeMinPercent: number;
  priceIncreasePercent: number;
  priceIncreaseMaxPercent: number;
  preferredLaw: string[];
}

export type NumericLimit = Exclude<keyof PlaybookLimits, "preferredLaw">;

export interface Playbook {
  version: string;
  clauses: ClauseDef[];
  limits: PlaybookLimits;
}

export type LimitUnit = "months" | "hours" | "days" | "years" | "usd" | "percent";

export interface LimitField {
  key: NumericLimit;
  clause: string;
  label: string;
  unit: LimitUnit;
  min: number;
  max: number;
}

export const LIMIT_FIELDS: LimitField[] = [
  { key: "liabilityCapMonths", clause: "LIABILITY_CAP", label: "Cap Floor", unit: "months", min: 1, max: 60 },
  { key: "liabilityCapDollars", clause: "LIABILITY_CAP", label: "Fixed Cap Floor", unit: "usd", min: 0, max: 1_000_000_000 },
  { key: "breachNoticeHours", clause: "BREACH_NOTIFICATION", label: "Preferred Notice", unit: "hours", min: 1, max: 720 },
  { key: "breachNoticeMaxHours", clause: "BREACH_NOTIFICATION", label: "Longest Notice", unit: "hours", min: 1, max: 2160 },
  { key: "terminationNoticeDays", clause: "TERMINATION_CONVENIENCE", label: "Longest Notice", unit: "days", min: 0, max: 365 },
  { key: "renewalNoticeDays", clause: "AUTO_RENEWAL", label: "Preferred Notice", unit: "days", min: 0, max: 365 },
  { key: "renewalNoticeMaxDays", clause: "AUTO_RENEWAL", label: "Longest Notice", unit: "days", min: 0, max: 365 },
  { key: "confidentialityYears", clause: "CONFIDENTIALITY", label: "Minimum Term", unit: "years", min: 0, max: 50 },
  { key: "cyberCoverage", clause: "INSURANCE", label: "Preferred Cyber Cover", unit: "usd", min: 0, max: 1_000_000_000 },
  { key: "cyberCoverageMin", clause: "INSURANCE", label: "Minimum Cyber Cover", unit: "usd", min: 0, max: 1_000_000_000 },
  { key: "uptimePercent", clause: "SERVICE_LEVELS", label: "Preferred Uptime", unit: "percent", min: 90, max: 100 },
  { key: "uptimeMinPercent", clause: "SERVICE_LEVELS", label: "Minimum Uptime", unit: "percent", min: 90, max: 100 },
  { key: "priceIncreasePercent", clause: "PRICE_INCREASE", label: "Preferred Cap", unit: "percent", min: 0, max: 100 },
  { key: "priceIncreaseMaxPercent", clause: "PRICE_INCREASE", label: "Highest Cap", unit: "percent", min: 0, max: 100 },
];

/** Each pair must satisfy lower <= upper, or the fallback band is empty. */
const ORDERED_PAIRS: [NumericLimit, NumericLimit][] = [
  ["breachNoticeHours", "breachNoticeMaxHours"],
  ["renewalNoticeDays", "renewalNoticeMaxDays"],
  ["cyberCoverageMin", "cyberCoverage"],
  ["uptimeMinPercent", "uptimePercent"],
  ["priceIncreasePercent", "priceIncreaseMaxPercent"],
];

const CLAUSE_TEXT: Omit<ClauseDef, "enabled">[] = [
  { key: "LIABILITY_CAP", title: "Limitation of Liability", preferred: "Cap ≥ 12 months fees; data breach and confidentiality uncapped or super-capped", fallback: "Cap ≥ 12 months fees without carve-outs", unacceptable: "Cap < 12 months fees", suggestion: "Each party's aggregate liability shall not exceed the fees paid or payable in the twelve (12) months preceding the claim, except that this cap shall not apply to breaches of Section [Confidentiality] or [Data Security], which shall be subject to a separate cap of three times (3x) such fees." },
  { key: "INDEMNITY", title: "Indemnification", preferred: "Vendor defends and indemnifies for IP infringement and data breach", fallback: "Vendor indemnity without explicit IP coverage", unacceptable: "Customer-only or no indemnity", suggestion: "Provider shall defend, indemnify and hold harmless Customer from any third-party claim alleging that the Services infringe or misappropriate any intellectual property right." },
  { key: "DATA_PROTECTION", title: "Data Protection / DPA", preferred: "DPA incorporated by reference", fallback: "Compliance with data protection laws stated", unacceptable: "No DPA when personal data is processed", suggestion: "The parties shall comply with the Data Processing Addendum attached as Exhibit [X], which is incorporated into this Agreement." },
  { key: "SECURITY_OBLIGATIONS", title: "Security Obligations", preferred: "Defined safeguards, SOC 2 / ISO 27001 maintained", fallback: "General industry-standard safeguards", unacceptable: "None on a high-risk vendor", suggestion: "Provider shall maintain administrative, physical and technical safeguards consistent with ISO/IEC 27001 or SOC 2 and provide its current SOC 2 Type II report annually." },
  { key: "BREACH_NOTIFICATION", title: "Breach Notification", preferred: "≤ 72 hours", fallback: "≤ 7 days or \"without undue delay\"", unacceptable: "No deadline or > 7 days", suggestion: "Provider shall notify Customer in writing within seventy-two (72) hours after becoming aware of a Security Incident affecting Customer Data." },
  { key: "TERMINATION_CONVENIENCE", title: "Termination for Convenience", preferred: "Customer may terminate on ≤ 90 days notice", fallback: "Exit at renewal only", unacceptable: "Vendor-only right", suggestion: "Customer may terminate this Agreement for convenience on thirty (30) days written notice." },
  { key: "AUTO_RENEWAL", title: "Auto-Renewal", preferred: "No auto-renew, or ≤ 30 days notice", fallback: "≤ 90 days notice", unacceptable: "> 90 days notice", suggestion: "This Agreement renews for successive one-year terms unless either party gives notice of non-renewal at least thirty (30) days before the end of the then-current term." },
  { key: "GOVERNING_LAW", title: "Governing Law", preferred: "Texas, Delaware or New York", fallback: "Another US state", unacceptable: "Non-US law", suggestion: "This Agreement is governed by the laws of the State of Texas, without regard to its conflict of laws principles." },
  { key: "CONFIDENTIALITY", title: "Confidentiality", preferred: "Mutual, ≥ 3 years, trade secrets indefinite", fallback: "< 3 years", unacceptable: "Missing", suggestion: "Obligations under this Section survive for five (5) years after termination, and for trade secrets for as long as they remain trade secrets." },
  { key: "DATA_USE", title: "Use of Customer Data", preferred: "Customer owns its data; vendor uses it only to provide the service", fallback: "Aggregated/de-identified use for service improvement", unacceptable: "Training or any-purpose use", suggestion: "Provider shall use Customer Data solely to provide the Services and shall not use Customer Data to train or improve any machine learning model." },
  { key: "UNILATERAL_AMENDMENT", title: "Amendments", preferred: "Written amendment signed by both parties", fallback: "-", unacceptable: "Vendor may change terms by posting", suggestion: "This Agreement may be amended only by a written instrument signed by authorized representatives of both parties." },
  { key: "SUBPROCESSORS", title: "Subprocessors", preferred: "Notice of new subprocessors with right to object", fallback: "Subprocessor list without notice", unacceptable: "Unrestricted, no notice", suggestion: "Provider shall give Customer at least thirty (30) days notice before engaging any new Subprocessor, and Customer may object on reasonable data protection grounds." },
  { key: "INSURANCE", title: "Insurance", preferred: "Cyber liability ≥ $5M", fallback: "Cyber liability ≥ $2M", unacceptable: "No cyber coverage on a high-risk vendor", suggestion: "Provider shall maintain cyber liability and technology errors & omissions insurance of at least $5,000,000 per claim." },
  { key: "SERVICE_LEVELS", title: "Service Levels", preferred: "≥ 99.9% uptime with credits", fallback: "≥ 99.5%", unacceptable: "< 99.5% for a critical service", suggestion: "Provider shall make the Services available 99.9% of each calendar month, excluding scheduled maintenance, with service credits per Exhibit [X]." },
  { key: "PRICE_INCREASE", title: "Price Increases", preferred: "≤ 5% or CPI", fallback: "≤ 7%", unacceptable: "Uncapped", suggestion: "Fees may increase upon renewal by no more than the lesser of five percent (5%) or CPI." },
  { key: "AUDIT_RIGHTS", title: "Audit Rights", preferred: "Audit right on reasonable notice", fallback: "Annual SOC 2 in lieu of audit", unacceptable: "No audit and no SOC 2 on a high-risk vendor", suggestion: "Upon thirty (30) days notice and no more than annually, Customer may audit Provider's compliance with its security obligations." },
];

export const DEFAULT_LIMITS: PlaybookLimits = {
  liabilityCapMonths: 12,
  liabilityCapDollars: 1_000_000,
  breachNoticeHours: 72,
  breachNoticeMaxHours: 168,
  terminationNoticeDays: 90,
  renewalNoticeDays: 30,
  renewalNoticeMaxDays: 90,
  confidentialityYears: 3,
  cyberCoverage: 5_000_000,
  cyberCoverageMin: 2_000_000,
  uptimePercent: 99.9,
  uptimeMinPercent: 99.5,
  priceIncreasePercent: 5,
  priceIncreaseMaxPercent: 7,
  preferredLaw: ["Texas", "Delaware", "New York"],
};

export const DEFAULT_PLAYBOOK: Playbook = {
  version: DEFAULT_PLAYBOOK_VERSION,
  clauses: CLAUSE_TEXT.map((c) => ({ ...c, enabled: true })),
  limits: DEFAULT_LIMITS,
};

export const CLAUSE_KEYS = CLAUSE_TEXT.map((c) => c.key);

const LIMIT_LABEL = new Map(LIMIT_FIELDS.map((f) => [f.key, f]));
const fieldName = (key: NumericLimit) => {
  const f = LIMIT_LABEL.get(key)!;
  const clause = CLAUSE_TEXT.find((c) => c.key === f.clause)!;
  return `${clause.title} ${f.label}`;
};

/** Problems that make a playbook unsafe to publish. Empty when it is valid. */
export function playbookErrors(p: Pick<Playbook, "clauses" | "limits">): string[] {
  const errors: string[] = [];
  const keys = p.clauses.map((c) => c.key);
  const missing = CLAUSE_KEYS.filter((k) => !keys.includes(k));
  if (missing.length || keys.length !== CLAUSE_KEYS.length) errors.push(`Playbook must have each clause once: ${CLAUSE_KEYS.length} clauses expected.`);
  if (!p.clauses.some((c) => c.enabled)) errors.push("Enable at least one clause.");
  for (const c of p.clauses) {
    if (!c.title.trim()) errors.push(`${c.key} needs a title.`);
    if (!c.suggestion.trim()) errors.push(`${c.title || c.key} needs suggested language.`);
  }
  for (const f of LIMIT_FIELDS) {
    const v = p.limits[f.key];
    if (!Number.isFinite(v) || v < f.min || v > f.max) errors.push(`${fieldName(f.key)} must be between ${f.min} and ${f.max}.`);
  }
  for (const [lower, upper] of ORDERED_PAIRS) {
    if (p.limits[lower] > p.limits[upper]) errors.push(`${fieldName(lower)} can't exceed ${fieldName(upper)}.`);
  }
  if (!p.limits.preferredLaw.some((s) => s.trim())) errors.push("Name at least one preferred governing law.");
  return errors;
}
