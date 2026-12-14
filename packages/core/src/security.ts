import { cite, splitSentences } from "./text.js";
import type { Citation, EvidenceType, Finding, Severity, Tier } from "./types.js";

export interface ControlDef {
  id: string;
  question: string;
  /** minimum tier at which the control is required ("FAST_LANE" = always) */
  requiredFrom: Tier;
  /** words that link a SOC 2 exception to this control */
  keywords: RegExp;
}

export const CONTROLS: ControlDef[] = [
  { id: "MFA", question: "Is MFA enforced for all workforce access to production and admin consoles?", requiredFrom: "FAST_LANE", keywords: /multi-?factor|\bMFA\b|2FA|two-factor/i },
  { id: "SSO", question: "Do you support SAML or OIDC single sign-on for customer users?", requiredFrom: "FAST_LANE", keywords: /single sign-on|\bSSO\b|SAML/i },
  { id: "ENCRYPTION_TRANSIT", question: "Is all customer data encrypted in transit with TLS 1.2+?", requiredFrom: "FAST_LANE", keywords: /\bTLS\b|in transit/i },
  { id: "ENCRYPTION_REST", question: "Is customer data encrypted at rest (AES-256 or equivalent)?", requiredFrom: "STANDARD", keywords: /at rest|AES|encrypt/i },
  { id: "ACCESS_REVIEWS", question: "Are user access reviews performed at least quarterly?", requiredFrom: "STANDARD", keywords: /access review|user access|terminated (users|employees)|deprovision/i },
  { id: "VULN_MGMT", question: "Do you scan for vulnerabilities and patch critical issues within 30 days?", requiredFrom: "STANDARD", keywords: /vulnerabilit|patch/i },
  { id: "PENTEST", question: "Do you run an independent penetration test at least annually?", requiredFrom: "STANDARD", keywords: /penetration test|pen ?test/i },
  { id: "LOGGING", question: "Are security events logged centrally and retained ≥ 1 year?", requiredFrom: "STANDARD", keywords: /logging|log review|monitoring|SIEM/i },
  { id: "IR_PLAN", question: "Do you have a tested incident response plan?", requiredFrom: "STANDARD", keywords: /incident response|incident management/i },
  { id: "SDLC", question: "Is code reviewed and security tested before release?", requiredFrom: "STANDARD", keywords: /change management|code review|SDLC|change request/i },
  { id: "BACKGROUND_CHECKS", question: "Are employees with data access background checked?", requiredFrom: "STANDARD", keywords: /background check|screening/i },
  { id: "DATA_DELETION", question: "Is customer data deleted within 30 days of termination on request?", requiredFrom: "STANDARD", keywords: /deletion|disposal|retention/i },
  { id: "SUBPROCESSOR_LIST", question: "Do you publish a current subprocessor list?", requiredFrom: "STANDARD", keywords: /subprocessor|subservice/i },
  { id: "BCP_DR", question: "Is disaster recovery tested at least annually with RTO ≤ 24h?", requiredFrom: "ELEVATED", keywords: /disaster recovery|business continuity|backup|restore/i },
  { id: "VENDOR_MGMT", question: "Do you assess the security of your own critical vendors?", requiredFrom: "ELEVATED", keywords: /vendor management|third[- ]party/i },
  { id: "PRIVILEGED_ACCESS", question: "Is privileged access just-in-time and session-recorded?", requiredFrom: "ELEVATED", keywords: /privileged|administrator|root access|admin access/i },
];

const TIER_RANK: Record<Tier, number> = { FAST_LANE: 0, STANDARD: 1, ELEVATED: 2 };

export function requiredControls(tier: Tier): ControlDef[] {
  return CONTROLS.filter((c) => TIER_RANK[c.requiredFrom] <= TIER_RANK[tier]);
}

export type Answer = "YES" | "NO" | "PARTIAL" | "NA";
export interface QuestionnaireAnswer {
  controlId: string;
  answer: Answer;
  comment?: string;
}

export interface Soc2Facts {
  reportType: "TYPE_I" | "TYPE_II" | null;
  periodStart: string | null;
  periodEnd: string | null;
  qualified: boolean;
  exceptions: { text: string; citation: Citation }[];
  subserviceOrgs: string[];
  /** subservice controls were excluded from testing (carve-out method) */
  carveOut: boolean;
  cuecs: { text: string; citation: Citation }[];
  citations: Record<string, Citation>;
}

const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December";
const DATE = String.raw`(?:(?:${MONTHS})\s+\d{1,2},\s+\d{4}|\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{4})`;

function toIso(s: string): string | null {
  const d = new Date(s.replace(/(\d{1,2})\/(\d{1,2})\/(\d{4})/, "$3-$1-$2"));
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

const SUBSERVICE_NAMES = /\b(Amazon Web Services|AWS|Microsoft Azure|Azure|Google Cloud(?: Platform)?|GCP|Snowflake|Cloudflare|Equinix|Okta|Stripe|Twilio|MongoDB)\b/g;
const CUEC_MENTION = /complementary user entity controls?|user entit(y|ies) (are|is) responsible|user entity responsibilit/i;
const MIN_CUEC_WORDS = 6;
const MAX_RATIONALE_CHARS = 200;
/** Gap after the audit period that a bridge letter can cover; older reports need a new audit. */
const BRIDGE_MIN_DAYS = 90;
const STALE_DAYS = 365;

const clip = (t: string) => (t.length > MAX_RATIONALE_CHARS ? t.slice(0, MAX_RATIONALE_CHARS - 3) + "..." : t);

/** Pulls the facts reviewers actually check from SOC 2 report text. */
export function extractSoc2(text: string): Soc2Facts {
  const sentences = splitSentences(text);
  const citations: Record<string, Citation> = {};
  let reportType: Soc2Facts["reportType"] = null;
  const typeS = sentences.find((s) => /type\s+(2|ii|1|i)\b/i.test(s.text));
  if (typeS) {
    reportType = /type\s+(2|ii)\b/i.test(typeS.text) ? "TYPE_II" : "TYPE_I";
    citations.reportType = cite(typeS, text);
  }

  let periodStart: string | null = null;
  let periodEnd: string | null = null;
  const periodRe = new RegExp(String.raw`(?:period|from)\s+(?:of\s+)?(${DATE})\s+(?:to|through|-|–)\s+(${DATE})`, "i");
  const asOfRe = new RegExp(String.raw`as of\s+(${DATE})`, "i");
  for (const s of sentences) {
    const m = s.text.match(periodRe);
    if (m) {
      periodStart = toIso(m[1]!);
      periodEnd = toIso(m[2]!);
      citations.period = cite(s, text);
      break;
    }
  }
  if (!periodEnd) {
    const s = sentences.find((x) => asOfRe.test(x.text));
    if (s) {
      periodEnd = toIso(s.text.match(asOfRe)![1]!);
      citations.period = cite(s, text);
    }
  }

  const qualS = sentences.find((s) => /qualified opinion|except for the (matter|effects)|adverse opinion/i.test(s.text) && !/unqualified/i.test(s.text));
  if (qualS) citations.qualified = cite(qualS, text);

  const exceptions = sentences
    .filter(
      (s) =>
        /(exceptions? (was |were )?noted|deviations? (was |were )?noted|exception:|not operating effectively|control (failure|deficiency))/i.test(s.text) &&
        !/no (exceptions|deviations) (were )?noted/i.test(s.text),
    )
    .map((s) => ({ text: s.text, citation: cite(s, text) }));

  const subservice = new Set<string>();
  let carveOut = false;
  for (const s of sentences) {
    if (/subservice organi[sz]ation|carve-out method|carved out|inclusive method/i.test(s.text)) {
      if (/carve-out|carved out/i.test(s.text)) {
        carveOut = true;
        citations.carveOut ??= cite(s, text);
      }
      for (const m of s.text.matchAll(SUBSERVICE_NAMES)) subservice.add(m[1]!);
    }
  }
  const cuecs = sentences
    .filter((s) => !s.isHeading && s.text.split(/\s+/).length >= MIN_CUEC_WORDS && (CUEC_MENTION.test(s.text) || CUEC_MENTION.test(s.heading)))
    .map((s) => ({ text: s.text, citation: cite(s, text) }));

  return { reportType, periodStart, periodEnd, qualified: !!qualS, exceptions, subserviceOrgs: [...subservice], carveOut, cuecs, citations };
}

export interface EvidenceItem {
  type: EvidenceType;
  text?: string;
  expiresAt?: string | null;
  name: string;
}

export interface SecurityReviewInput {
  tier: Tier;
  evidence: EvidenceItem[];
  requiredEvidence: EvidenceType[];
  answers: QuestionnaireAnswer[];
  /** ISO date treated as "today"; injectable for tests */
  asOf?: string;
}

export interface SecurityReview {
  findings: Finding[];
  soc2: Soc2Facts | null;
  coverage: { required: number; satisfied: number };
}

const DAY = 86_400_000;
const EVIDENCE_LABEL: Record<string, string> = { SOC2: "SOC 2 or ISO 27001", QUESTIONNAIRE: "questionnaire", PENTEST: "pen test", INSURANCE: "insurance certificate", BCP: "business continuity plan", ISO27001: "ISO 27001" };
const evLabel = (t: string) => EVIDENCE_LABEL[t] ?? t;
const f = (key: string, title: string, outcome: Finding["outcome"], severity: Severity, rationale: string, citation: Citation | null = null, confidence = 0.9): Finding => ({
  key,
  category: "SECURITY",
  title,
  outcome,
  severity,
  rationale,
  citation,
  source: "RULE",
  confidence,
});

function bridgeFinding(evidence: EvidenceItem[], ageDays: number, now: number, citation: Citation | null): Finding {
  const letter = evidence.find((e) => e.type === "BRIDGE_LETTER" && (!e.expiresAt || new Date(e.expiresAt).getTime() >= now));
  if (letter)
    return f("SOC2_BRIDGE", "Bridge letter on file", "ACCEPTABLE", "INFO", `${letter.name} covers the ${ageDays}-day gap. It's a management assertion, not audited.`, citation, 0.85);
  return f("SOC2_BRIDGE", "Bridge letter needed", "FALLBACK", "LOW", `Period ended ${ageDays} days ago. Request a bridge letter covering the gap.`, citation);
}

export function reviewSecurity(input: SecurityReviewInput): SecurityReview {
  const now = new Date(input.asOf ?? new Date().toISOString().slice(0, 10)).getTime();
  const findings: Finding[] = [];

  // ---- missing / expired evidence
  for (const type of input.requiredEvidence.filter((t) => !["MSA", "DPA"].includes(t))) {
    const items = input.evidence.filter((e) => e.type === type || (type === "SOC2" && e.type === "ISO27001"));
    if (!items.length) {
      findings.push(f(`EVIDENCE_MISSING:${type}`, `Missing ${evLabel(type)}`, "ESCALATE", type === "SOC2" || type === "QUESTIONNAIRE" ? "HIGH" : "MEDIUM", `Required for this tier and not uploaded.`));
      continue;
    }
    const live = items.filter((e) => !e.expiresAt || new Date(e.expiresAt).getTime() >= now);
    if (!live.length)
      findings.push(f(`EVIDENCE_EXPIRED:${type}`, `Expired ${evLabel(type)}`, "ESCALATE", "HIGH", `Every uploaded ${type} is past its expiry date.`));
  }

  // ---- SOC 2 facts
  const socDoc = input.evidence.find((e) => e.type === "SOC2" && e.text);
  let soc2: Soc2Facts | null = null;
  if (socDoc?.text) {
    soc2 = extractSoc2(socDoc.text);
    if (soc2.reportType === "TYPE_I" && input.tier !== "FAST_LANE")
      findings.push(f("SOC2_TYPE_I", "SOC 2 is Type I only", "FALLBACK", "MEDIUM", "Type I tests design only, not operating effectiveness.", soc2.citations.reportType ?? null));
    if (soc2.periodEnd) {
      const age = Math.floor((now - new Date(soc2.periodEnd).getTime()) / DAY);
      if (age > STALE_DAYS) findings.push(f("SOC2_STALE", "SOC 2 report is stale", "ESCALATE", "HIGH", `Period ended ${soc2.periodEnd}, ${age} days ago. Request the current report.`, soc2.citations.period ?? null));
      else if (age > BRIDGE_MIN_DAYS) findings.push(bridgeFinding(input.evidence, age, now, soc2.citations.period ?? null));
    } else {
      findings.push(f("SOC2_PERIOD_UNKNOWN", "SOC 2 period not found", "FALLBACK", "MEDIUM", "Couldn't find the audit period. Check the report manually.", null, 0.5));
    }
    if (soc2.qualified) findings.push(f("SOC2_QUALIFIED", "Qualified auditor opinion", "ESCALATE", "CRITICAL", "Auditor issued a qualified or adverse opinion.", soc2.citations.qualified ?? null));
    soc2.exceptions.forEach((ex, i) => findings.push(f(`SOC2_EXCEPTION:${i}`, "SOC 2 exception noted", "FALLBACK", "MEDIUM", clip(ex.text), ex.citation)));
    if (soc2.carveOut)
      for (const org of soc2.subserviceOrgs)
        findings.push(f(`SOC2_CARVE_OUT:${org}`, `Carved out: ${org}`, "FALLBACK", "LOW", `${org}'s controls weren't tested in this report. Get ${org}'s own SOC 2 Type II or confirm it on file.`, soc2.citations.carveOut ?? null, 0.85));
    soc2.cuecs.forEach((c, i) => findings.push(f(`SOC2_CUEC:${i}`, "User entity control to confirm", "FALLBACK", "LOW", `Name the internal owner who operates this. ${clip(c.text)}`, c.citation, 0.8)));
  }

  // ---- questionnaire gaps and contradictions
  const req = requiredControls(input.tier);
  const byId = new Map(input.answers.map((a) => [a.controlId, a]));
  let satisfied = 0;
  for (const c of req) {
    const a = byId.get(c.id);
    if (!a) {
      findings.push(f(`CONTROL_UNANSWERED:${c.id}`, `Unanswered: ${c.id}`, "FALLBACK", "MEDIUM", c.question));
      continue;
    }
    if (a.answer === "YES") {
      const contra = soc2?.exceptions.find((ex) => c.keywords.test(ex.text));
      if (contra) {
        findings.push(f(`CONTRADICTION:${c.id}`, `Contradiction: ${c.id}`, "ESCALATE", "HIGH", `Vendor answered YES, but the SOC 2 notes an exception on this control.`, contra.citation));
      } else satisfied++;
    } else if (a.answer === "NA") {
      findings.push(f(`CONTROL_NA:${c.id}`, `Marked N/A: ${c.id}`, "FALLBACK", "LOW", `${c.question} Vendor says not applicable${a.comment ? `: "${a.comment}"` : "."}`));
    } else {
      const sev: Severity = a.answer === "NO" ? (input.tier === "ELEVATED" ? "HIGH" : "MEDIUM") : "LOW";
      findings.push(f(`CONTROL_GAP:${c.id}`, `Control gap: ${c.id}`, a.answer === "NO" && input.tier === "ELEVATED" ? "ESCALATE" : "FALLBACK", sev, `${c.question} Answer: ${a.answer}${a.comment ? ` ("${a.comment}")` : ""}.`));
    }
  }

  return { findings, soc2, coverage: { required: req.length, satisfied } };
}
