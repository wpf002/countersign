import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  benchmarks,
  classifyEvidence,
  mapSig,
  readSig,
  readSigMapping,
  mapCaiq,
  parseCsv,
  readCaiq,
  domainSignals,
  isPrivateAddress,
  isScannableDomain,
  worstSignal,
  renewalAction,
  renewalStage,
  approvalGate,
  buildPackage,
  canComplete,
  classify,
  compareToBaseline,
  cycleBreakdown,
  DEFAULT_PLAYBOOK,
  evaluate,
  extractSoc2,
  locateQuote,
  mergeFindings,
  outcomeChanges,
  packageMarkdown,
  parseAiFindings,
  playbookErrors,
  reassessDate,
  toCsv,
  redlineEntries,
  reviewContract,
  reviewSecurity,
  scorePlaybook,
  selectedForSampling,
  splitSentences,
  vendorPosture,
  type GoldDocument,
  type Intake,
  type Playbook,
  type Label,
  type Outcome,
} from "../src/index.js";

const fx = (f: string) => readFileSync(join(__dirname, "../../../fixtures", f), "utf8");

const base: Intake = {
  vendorName: "Acme",
  serviceDescription: "Design tool",
  businessJustification: "Team needs it",
  category: "SAAS",
  annualSpendUsd: 12_000,
  dataTypes: ["INTERNAL"],
  access: "SSO_USER",
  criticality: "LOW",
  usesVendorPaper: false,
  offshoreDataProcessing: false,
};

describe("tiering", () => {
  it("fast-lanes low-risk SaaS on our paper and skips legal", () => {
    const d = classify(base);
    expect(d.tier).toBe("FAST_LANE");
    expect(d.reviews.map((r) => r.type)).toEqual(["PROCUREMENT", "SECURITY"]);
    expect(d.reviews.find((r) => r.type === "SECURITY")?.depth).toBe("LIGHT");
  });
  it("skips security entirely when no data and no access", () => {
    const d = classify({ ...base, dataTypes: ["NONE"], access: "NONE" });
    expect(d.reviews.map((r) => r.type)).toEqual(["PROCUREMENT"]);
  });
  it("vendor paper blocks fast lane", () => {
    const d = classify({ ...base, usesVendorPaper: true });
    expect(d.tier).toBe("STANDARD");
    expect(d.reasons.map((r) => r.rule)).toContain("F5");
    expect(d.reviews.map((r) => r.type)).toContain("LEGAL");
  });
  it("personal data adds privacy and DPA", () => {
    const d = classify({ ...base, dataTypes: ["PERSONAL"] });
    expect(d.tier).toBe("STANDARD");
    expect(d.reviews.map((r) => r.type)).toContain("PRIVACY");
    expect(d.requiredEvidence).toContain("DPA");
  });
  it("production access is elevated with exec sign-off and full evidence", () => {
    const d = classify({ ...base, access: "PRODUCTION", annualSpendUsd: 150_000 });
    expect(d.tier).toBe("ELEVATED");
    expect(d.reviews.map((r) => r.type)).toEqual(["PROCUREMENT", "LEGAL", "SECURITY", "FINANCE", "EXECUTIVE"]);
    expect(d.requiredEvidence).toEqual(expect.arrayContaining(["PENTEST", "INSURANCE", "BCP"]));
    expect(d.reassessMonths).toBe(12);
  });
  it("sampling is deterministic and roughly matches the rate", () => {
    const ids = Array.from({ length: 2000 }, (_, i) => `case-${i}`);
    const picked = ids.filter((id) => selectedForSampling(id, 0.1)).length;
    expect(picked).toBeGreaterThan(140);
    expect(picked).toBeLessThan(260);
    expect(selectedForSampling("x", 0.1)).toBe(selectedForSampling("x", 0.1));
  });
});

describe("sentence splitting", () => {
  it("keeps offsets exact and doesn't split decimals or abbreviations", () => {
    const t = "1. Services\nProvider offers 99.9% uptime in the U.S. market. Fees are due.\n\n2. Fees\nPay on time.";
    const s = splitSentences(t);
    for (const x of s) expect(t.slice(x.start, x.end).replace(/\s+/g, " ")).toBe(x.text);
    expect(s.some((x) => x.text.includes("99.9% uptime in the U.S. market."))).toBe(true);
    expect(s.find((x) => x.text === "Pay on time.")?.heading).toBe("2. Fees");
  });
});

function outcomes(file: string, ctx = { tier: "STANDARD" as const, personalData: true }) {
  return Object.fromEntries(reviewContract(fx(file), ctx).map((f) => [f.key, f.outcome]));
}

describe("contract review", () => {
  const gold = JSON.parse(fx("gold-labels.json")) as { documents: Record<string, Record<string, Outcome>> };
  for (const doc of Object.keys(gold.documents)) {
    it(`matches gold labels for ${doc}`, () => {
      expect(outcomes(`${doc}.txt`)).toEqual(gold.documents[doc]);
    });
  }
  it("every flagged finding with a citation quotes the source exactly", () => {
    const text = fx("msa-vendor-paper.txt");
    for (const f of reviewContract(text, { tier: "STANDARD", personalData: true })) {
      if (f.citation && !f.citation.quote.endsWith("...")) expect(text.slice(f.citation.start, f.citation.end)).toBe(f.citation.quote);
    }
  });
  it("ELEVATED tightens missing-clause outcomes", () => {
    const strict = Object.fromEntries(reviewContract(fx("msa-vendor-paper.txt"), { tier: "ELEVATED", personalData: true }).map((f) => [f.key, f.outcome]));
    expect(strict.SECURITY_OBLIGATIONS).toBe("ESCALATE");
    expect(strict.INSURANCE).toBe("ESCALATE");
  });
});

describe("security review", () => {
  it("extracts SOC 2 facts", () => {
    const s = extractSoc2(fx("soc2-northwind.txt"));
    expect(s.reportType).toBe("TYPE_II");
    expect(s.periodStart).toBe("2026-01-01");
    expect(s.periodEnd).toBe("2026-09-30");
    expect(s.qualified).toBe(false);
    expect(s.exceptions).toHaveLength(1);
    expect(s.subserviceOrgs).toContain("Amazon Web Services");
  });
  it("flags contradiction between questionnaire and SOC 2 exception", () => {
    const r = reviewSecurity({
      tier: "STANDARD",
      asOf: "2027-01-15",
      requiredEvidence: ["SOC2", "QUESTIONNAIRE"],
      evidence: [
        { type: "SOC2", name: "soc2.pdf", text: fx("soc2-northwind.txt") },
        { type: "QUESTIONNAIRE", name: "q" },
      ],
      answers: [
        { controlId: "MFA", answer: "YES" },
        { controlId: "ACCESS_REVIEWS", answer: "YES" },
        { controlId: "PENTEST", answer: "NO", comment: "planned Q1" },
      ],
    });
    const keys = r.findings.map((f) => f.key);
    expect(keys).toContain("CONTRADICTION:ACCESS_REVIEWS");
    expect(keys).not.toContain("CONTRADICTION:MFA");
    expect(keys).toContain("CONTROL_GAP:PENTEST");
    expect(keys).toContain("SOC2_BRIDGE");
    expect(keys).toContain("CONTROL_UNANSWERED:SSO");
  });
  it("flags stale, Type I, qualified reports and missing evidence", () => {
    const r = reviewSecurity({
      tier: "ELEVATED",
      asOf: "2026-12-14",
      requiredEvidence: ["SOC2", "QUESTIONNAIRE", "PENTEST"],
      evidence: [{ type: "SOC2", name: "l.pdf", text: fx("soc2-lumora.txt") }],
      answers: [],
    });
    const keys = r.findings.map((f) => f.key);
    expect(keys).toEqual(expect.arrayContaining(["SOC2_TYPE_I", "SOC2_STALE", "SOC2_QUALIFIED", "EVIDENCE_MISSING:QUESTIONNAIRE", "EVIDENCE_MISSING:PENTEST"]));
  });
  it("lists each CUEC and carved-out subservice org with citations", () => {
    const text = fx("soc2-northwind.txt");
    const s = extractSoc2(text);
    expect(s.carveOut).toBe(true);
    expect(s.cuecs).toHaveLength(1);
    expect(s.cuecs[0]!.text).toMatch(/user provisioning/);
    expect(text.slice(s.cuecs[0]!.citation.start, s.cuecs[0]!.citation.end)).toBe(s.cuecs[0]!.citation.quote);
    const r = reviewSecurity({ tier: "STANDARD", asOf: "2026-10-15", requiredEvidence: ["SOC2"], evidence: [{ type: "SOC2", name: "s", text }], answers: [] });
    const byKey = Object.fromEntries(r.findings.map((f) => [f.key, f]));
    expect(byKey["SOC2_CARVE_OUT:Amazon Web Services"]?.outcome).toBe("FALLBACK");
    expect(byKey["SOC2_CUEC:0"]?.citation?.quote).toMatch(/complementary user entity controls/);
  });
  it("clears the bridge gap with a current bridge letter and keeps stale reports escalated", () => {
    const base = { tier: "STANDARD" as const, requiredEvidence: ["SOC2" as const], answers: [] };
    const soc = { type: "SOC2" as const, name: "s", text: fx("soc2-northwind.txt") };
    const letter = { type: "BRIDGE_LETTER" as const, name: "bridge.pdf", expiresAt: "2027-03-31" };
    const without = reviewSecurity({ ...base, asOf: "2027-01-15", evidence: [soc] }).findings.find((f) => f.key === "SOC2_BRIDGE");
    const covered = reviewSecurity({ ...base, asOf: "2027-01-15", evidence: [soc, letter] }).findings.find((f) => f.key === "SOC2_BRIDGE");
    const lapsed = reviewSecurity({ ...base, asOf: "2027-05-01", evidence: [soc, letter] }).findings.find((f) => f.key === "SOC2_BRIDGE");
    const stale = reviewSecurity({ ...base, asOf: "2027-12-01", evidence: [soc, letter] }).findings.map((f) => f.key);
    expect(without?.outcome).toBe("FALLBACK");
    expect(covered?.outcome).toBe("ACCEPTABLE");
    expect(covered?.rationale).toMatch(/management assertion/);
    expect(lapsed?.outcome).toBe("FALLBACK");
    expect(stale).toContain("SOC2_STALE");
    expect(stale).not.toContain("SOC2_BRIDGE");
  });
  it("flags expired evidence", () => {
    const r = reviewSecurity({ tier: "STANDARD", asOf: "2026-12-14", requiredEvidence: ["SOC2"], evidence: [{ type: "SOC2", name: "old", expiresAt: "2026-01-01" }], answers: [] });
    expect(r.findings.map((f) => f.key)).toContain("EVIDENCE_EXPIRED:SOC2");
  });
});

describe("cycle time", () => {
  const h = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 3_600_000).toISOString();
  it("buckets always sum to elapsed and prioritize active > queue > vendor", () => {
    const c = cycleBreakdown({
      submittedAt: h(0),
      closedAt: h(100),
      events: [
        { taskId: "legal", at: h(2), status: "QUEUED" },
        { taskId: "sec", at: h(2), status: "QUEUED" },
        { taskId: "legal", at: h(10), status: "ACTIVE" },
        { taskId: "sec", at: h(12), status: "WAITING_VENDOR" },
        { taskId: "legal", at: h(14), status: "DONE" },
        { taskId: "sec", at: h(60), status: "ACTIVE" },
        { taskId: "sec", at: h(64), status: "DONE" },
      ],
    });
    const H = 3_600_000;
    expect(c.elapsedMs).toBe(100 * H);
    expect(Object.values(c.buckets).reduce((a, b) => a + b, 0)).toBe(100 * H);
    expect(c.buckets.INTERNAL_QUEUE).toBe(10 * H);
    expect(c.buckets.ACTIVE_REVIEW).toBe(8 * H);
    expect(c.buckets.VENDOR_WAIT).toBe(46 * H);
    expect(c.buckets.APPROVAL_QUEUE).toBe(36 * H);
    expect(c.perTask.sec?.vendorMs).toBe(48 * H);
  });
  it("deferred exec task doesn't count as queue while others wait on vendor", () => {
    const H = 3_600_000;
    const c = cycleBreakdown({
      submittedAt: h(0),
      closedAt: h(10),
      deferredTaskIds: ["exec"],
      events: [
        { taskId: "legal", at: h(0), status: "WAITING_VENDOR" },
        { taskId: "exec", at: h(0), status: "QUEUED" },
        { taskId: "legal", at: h(6), status: "DONE" },
      ],
    });
    expect(c.buckets.VENDOR_WAIT).toBe(6 * H);
    expect(c.buckets.INTERNAL_QUEUE).toBe(4 * H);
  });
  it("compares to baseline by tier", () => {
    const rows = compareToBaseline(
      [{ tier: "FAST_LANE", elapsedDays: 10 }, { tier: "FAST_LANE", elapsedDays: 12 }, { tier: "STANDARD", elapsedDays: 30 }],
      [{ tier: "FAST_LANE", elapsedDays: 2 }, { tier: "STANDARD", elapsedDays: 27 }],
    );
    const fl = rows.find((r) => r.tier === "FAST_LANE")!;
    expect(fl.elapsedReduction).toBeCloseTo(1 - 2 / 11);
    expect(fl.meetsTarget).toBe(true);
    expect(rows.find((r) => r.tier === "STANDARD")!.meetsTarget).toBe(false);
  });
});

describe("evaluation", () => {
  it("computes precision, recall and critical misses", () => {
    const gold: Label[] = [
      { docId: "a", key: "X", outcome: "ESCALATE" },
      { docId: "a", key: "Y", outcome: "ACCEPTABLE" },
      { docId: "a", key: "Z", outcome: "FALLBACK" },
    ];
    const pred: Label[] = [
      { docId: "a", key: "X", outcome: "ACCEPTABLE" },
      { docId: "a", key: "Y", outcome: "FALLBACK" },
      { docId: "a", key: "Z", outcome: "FALLBACK" },
    ];
    const r = evaluate(pred, gold);
    expect(r.precision).toBe(0.5);
    expect(r.recall).toBe(0.5);
    expect(r.highSeverityRecall).toBe(0);
    expect(r.criticalMisses).toHaveLength(1);
    expect(r.passes).toBe(false);
  });
  it("rule engine clears the PoC bar on the fixture gold set", () => {
    expect(scorePlaybook(DEFAULT_PLAYBOOK, goldCorpus()).report.passes).toBe(true);
  });
});

function goldCorpus(): GoldDocument[] {
  const gold = JSON.parse(fx("gold-labels.json")) as { documents: Record<string, Record<string, Outcome>> };
  return Object.entries(gold.documents).map(([docId, labels]) => ({ docId, text: fx(`${docId}.txt`), context: { tier: "STANDARD", personalData: true }, labels }));
}

function withPlaybook(change: (p: Playbook) => void): Playbook {
  const p = structuredClone(DEFAULT_PLAYBOOK);
  change(p);
  return p;
}

describe("playbook", () => {
  const ctx = { tier: "STANDARD" as const, personalData: true };
  const finding = (file: string, key: string, p: Playbook) => reviewContract(fx(file), ctx, p).find((f) => f.key === key);

  it("applies edited limits to the rule engine", () => {
    const strict = withPlaybook((p) => (p.limits.liabilityCapMonths = 24));
    const cap = finding("msa-balanced.txt", "LIABILITY_CAP", strict)!;
    expect(cap.outcome).toBe("ESCALATE");
    expect(cap.rationale).toContain("24-months");
    const lenient = withPlaybook((p) => (p.limits.cyberCoverage = 2_000_000));
    expect(finding("msa-middle.txt", "INSURANCE", DEFAULT_PLAYBOOK)!.outcome).toBe("FALLBACK");
    expect(finding("msa-middle.txt", "INSURANCE", lenient)!.outcome).toBe("ACCEPTABLE");
  });

  it("uses edited clause text for suggestions and skips disabled clauses", () => {
    const p = withPlaybook((x) => {
      x.clauses.find((c) => c.key === "INSURANCE")!.suggestion = "Carry $10M cyber cover.";
      x.clauses.find((c) => c.key === "AUDIT_RIGHTS")!.enabled = false;
    });
    const findings = reviewContract(fx("msa-middle.txt"), ctx, p);
    expect(findings.find((f) => f.key === "INSURANCE")!.suggestion).toBe("Carry $10M cyber cover.");
    expect(findings.some((f) => f.key === "AUDIT_RIGHTS")).toBe(false);
    expect(findings).toHaveLength(DEFAULT_PLAYBOOK.clauses.length - 1);
  });

  it("rejects limits that leave an empty fallback band", () => {
    expect(playbookErrors(DEFAULT_PLAYBOOK)).toEqual([]);
    const bad = withPlaybook((p) => {
      p.limits.breachNoticeHours = 200;
      p.limits.preferredLaw = [" "];
      p.clauses.pop();
    });
    const errors = playbookErrors(bad);
    expect(errors).toContain("Breach Notification Preferred Notice can't exceed Breach Notification Longest Notice.");
    expect(errors).toContain("Name at least one preferred governing law.");
    expect(errors.some((e) => e.startsWith("Playbook must have each clause once"))).toBe(true);
  });

  it("lists gold-set outcome changes and fails the eval when coverage drops", () => {
    const corpus = goldCorpus();
    const before = scorePlaybook(DEFAULT_PLAYBOOK, corpus);
    const tighter = scorePlaybook(withPlaybook((p) => (p.limits.breachNoticeHours = 24)), corpus);
    expect(outcomeChanges(before.outcomes, tighter.outcomes, corpus)).toContainEqual({ docId: "msa-balanced", key: "BREACH_NOTIFICATION", before: "ACCEPTABLE", after: "FALLBACK", gold: "ACCEPTABLE" });
    const blind = scorePlaybook(withPlaybook((p) => (p.clauses.find((c) => c.key === "INDEMNITY")!.enabled = false)), corpus);
    expect(blind.report.criticalMisses.some((m) => m.key === "INDEMNITY")).toBe(true);
    expect(blind.report.passes).toBe(false);
  });
});

describe("AI guardrails", () => {
  const text = fx("msa-middle.txt");
  it("keeps findings whose quotes exist, drops invented quotes and bad keys", () => {
    const raw = JSON.stringify({
      findings: [
        { key: "LIABILITY_CAP", outcome: "FALLBACK", severity: "MEDIUM", rationale: "no carve-outs", quote: "Each party's aggregate liability shall not exceed the amounts paid by Customer in the twelve (12) months before the claim.", confidence: 0.9 },
        { key: "INDEMNITY", outcome: "ESCALATE", severity: "HIGH", rationale: "made up", quote: "Customer shall indemnify Vendor for everything.", confidence: 0.9 },
        { key: "NOT_A_CLAUSE", outcome: "FALLBACK", severity: "LOW", rationale: "x", quote: null },
      ],
    });
    const r = parseAiFindings("Sure! " + raw, text);
    expect(r.findings.map((f) => f.key)).toEqual(["LIABILITY_CAP"]);
    expect(r.dropped.map((d) => d.reason)).toEqual(["Quote not found in document", "Unknown clause key"]);
    const c = r.findings[0]!.citation!;
    expect(text.slice(c.start, c.end)).toContain("aggregate liability");
  });
  it("locates quotes across line wraps and smart quotes", () => {
    const t = "The Vendor’s   liability\nshall not exceed fees.";
    expect(locateQuote(t, "The Vendor's liability shall not exceed fees.")).toEqual({ start: 0, end: t.length, quote: t });
  });
  it("merge keeps AI only where it disagrees", () => {
    const rule = reviewContract(text, { tier: "STANDARD", personalData: true });
    const ai = rule.map((f) => ({ ...f, source: "AI" as const, outcome: f.key === "GOVERNING_LAW" ? ("ESCALATE" as const) : f.outcome }));
    expect(mergeFindings(rule, ai).filter((f) => f.source === "AI").map((f) => f.key)).toEqual(["AI:GOVERNING_LAW"]);
  });
});

describe("approval gate and package", () => {
  it("blocks on open reviews, rejections and open escalations", () => {
    const g = approvalGate(
      [{ type: "LEGAL", status: "DONE", decision: "REJECTED" }, { type: "SECURITY", status: "ACTIVE" }],
      [{ key: "X", title: "Cap", outcome: "ESCALATE", severity: "HIGH", status: "OPEN" }],
    );
    expect(g.ready).toBe(false);
    expect(g.rejected).toBe(true);
    expect(g.blockers).toHaveLength(3);
  });
  it("exec waits for other reviews", () => {
    expect(canComplete("EXECUTIVE", [{ type: "LEGAL", status: "ACTIVE" }, { type: "EXECUTIVE", status: "QUEUED" }]).ok).toBe(false);
  });
  it("renders a package with reassessment capped by earliest exception expiry", () => {
    const p = buildPackage({
      caseId: "c1",
      reference: "CS-0001",
      intake: base,
      requester: "Dana",
      tier: "STANDARD",
      policyVersion: "p",
      playbookVersion: "pb",
      reasons: [{ rule: "F5", text: "Vendor paper" }],
      sampledForSecondReview: false,
      reviews: [{ type: "LEGAL", reviewer: "Lee", decision: "APPROVED_WITH_CONDITIONS", note: "ok | fine", completedAt: "2026-12-01", minutes: 30 }],
      findings: [{ key: "LIABILITY_CAP", title: "Limitation of Liability", outcome: "ESCALATE", severity: "HIGH", status: "EXCEPTION", category: "LEGAL", rationale: "3 months", resolutionNote: "Accepted", quote: null, source: "RULE" }],
      exceptions: [{ title: "Low cap", rationale: "Small spend", compensatingControls: "No customer data", approvedBy: "GC", expiresAt: "2027-06-01T00:00:00.000Z" }],
      evidence: [{ type: "MSA", name: "msa.docx", version: 2, sha256: "abcdef0123456789", expiresAt: null }],
      decision: { status: "APPROVED", by: "Exec", at: "2026-12-10T00:00:00.000Z" },
      reassessMonths: 24,
      cycle: { elapsedDays: 9, activeDays: 1, queueDays: 3, vendorWaitDays: 4, approvalQueueDays: 1 },
    });
    expect(p.residualRisk).toBe("MODERATE");
    expect(p.reassessBy).toBe("2027-06-01");
    const m = packageMarkdown(p);
    expect(m).toContain("# Approval Package: Acme");
    expect(m).toContain("ok \\| fine");
  });
});

describe("vendor posture", () => {
  const now = new Date("2026-12-14T00:00:00Z");
  const approved = (closedAt: string, months = 12, extra: Partial<Parameters<typeof vendorPosture>[0][number]> = {}) => ({
    status: "APPROVED" as const,
    submittedAt: new Date(closedAt),
    closedAt: new Date(closedAt),
    reassessMonths: months,
    exceptionExpiries: [],
    evidenceExpiries: [],
    ...extra,
  });

  it("returns null for a vendor with no requests", () => {
    expect(vendorPosture([], now)).toBeNull();
  });

  it("is current well inside the reassessment window", () => {
    const p = vendorPosture([approved("2026-06-01T00:00:00Z")], now)!;
    expect(p.standing).toBe("CURRENT");
    expect(p.reassessBy?.toISOString().slice(0, 10)).toBe("2027-06-01");
  });

  it("is due soon within 60 days and overdue after the date", () => {
    expect(vendorPosture([approved("2026-01-20T00:00:00Z")], now)!.standing).toBe("DUE_SOON");
    expect(vendorPosture([approved("2025-11-01T00:00:00Z")], now)!.standing).toBe("OVERDUE");
  });

  it("pulls reassessment forward to the first exception expiry", () => {
    const p = vendorPosture([approved("2026-06-01T00:00:00Z", 24, { exceptionExpiries: [new Date("2027-01-31T00:00:00Z")] })], now)!;
    expect(p.reassessBy?.toISOString().slice(0, 10)).toBe("2027-01-31");
    expect(p.standing).toBe("DUE_SOON");
  });

  it("uses the latest request, so a new review in flight wins over an old approval", () => {
    const inFlight = { ...approved("2026-12-01T00:00:00Z"), status: "IN_REVIEW" as const, closedAt: null };
    const p = vendorPosture([approved("2025-01-01T00:00:00Z"), inFlight], now)!;
    expect(p.standing).toBe("IN_REVIEW");
    expect(p.reassessBy).toBeNull();
  });

  it("reports the next evidence expiry and ignores lapsed ones", () => {
    const p = vendorPosture([approved("2026-06-01T00:00:00Z", 12, { evidenceExpiries: [new Date("2026-01-01T00:00:00Z"), new Date("2027-03-01T00:00:00Z")] })], now)!;
    expect(p.nextEvidenceExpiry?.toISOString().slice(0, 10)).toBe("2027-03-01");
  });

  it("reassessDate keeps the interval when exceptions expire later", () => {
    expect(reassessDate(new Date("2026-01-15T00:00:00Z"), 6, [new Date("2027-01-01T00:00:00Z")]).toISOString().slice(0, 10)).toBe("2026-07-15");
  });
});

describe("redline", () => {
  const finding = (key: string, start: number, end: number, extra: Partial<Parameters<typeof redlineEntries>[0][number]> = {}) => ({
    key,
    category: "LEGAL",
    title: key,
    outcome: "FALLBACK" as const,
    status: "OPEN",
    rationale: "r",
    suggestion: "Use our cap.",
    citation: { start, end, quote: `q${start}` },
    ...extra,
  });
  it("keeps open, cited contract findings with playbook language in document order", () => {
    const out = redlineEntries([
      finding("LATE", 500, 520),
      finding("EARLY", 10, 40),
      finding("DONE", 60, 70, { status: "ACCEPTED" }),
      finding("FINE", 80, 90, { outcome: "ACCEPTABLE" }),
      finding("NO_TEXT", 100, 110, { suggestion: null }),
      finding("SEC", 120, 130, { category: "SECURITY" }),
    ]);
    expect(out.map((e) => e.key)).toEqual(["EARLY", "LATE"]);
    expect(out[0]).toMatchObject({ original: "q10", proposed: "Use our cap." });
  });
  it("drops findings whose quote overlaps an earlier one", () => {
    const out = redlineEntries([finding("A", 10, 50), finding("B", 30, 60), finding("C", 50, 70)]);
    expect(out.map((e) => e.key)).toEqual(["A", "C"]);
  });
});

describe("csv", () => {
  it("quotes separators and neutralizes formula cells", () => {
    const out = toCsv(["Name", "Note"], [["Acme, Inc.", 'Said "hi"'], ["=HYPERLINK(1)", null], [-3, "@sum"]]);
    expect(out).toBe('Name,Note\r\n"Acme, Inc.","Said ""hi"""\r\n\'=HYPERLINK(1),\r\n-3,\'@sum\r\n');
  });
});

describe("evidence renewals", () => {
  const now = new Date("2027-01-01T00:00:00Z");
  const inDays = (d: number) => new Date(now.getTime() + d * 86_400_000);

  it("stages by days left: 0 beyond 60, then 1, 2 and 3 at 60, 30 and 7 days", () => {
    expect(renewalStage(inDays(90), now)).toBe(0);
    expect(renewalStage(inDays(60), now)).toBe(1);
    expect(renewalStage(inDays(30), now)).toBe(2);
    expect(renewalStage(inDays(7), now)).toBe(3);
    expect(renewalStage(inDays(-5), now)).toBe(3);
  });

  it("requests once, reminds when a later stage is reached, and stays quiet in between", () => {
    expect(renewalAction(inDays(90), now, 0)).toBeNull();
    expect(renewalAction(inDays(45), now, 0)).toBe("REQUEST");
    expect(renewalAction(inDays(45), now, 1)).toBeNull();
    expect(renewalAction(inDays(20), now, 1)).toBe("REMIND");
    expect(renewalAction(inDays(3), now, 2)).toBe("REMIND");
    expect(renewalAction(inDays(3), now, 3)).toBeNull();
    expect(renewalAction(inDays(5), now, 0)).toBe("REQUEST");
  });
});

describe("outside-in signals", () => {
  const healthy = { tlsDaysLeft: 200, tlsError: null, hsts: true, spf: true, dmarcPolicy: "reject" as const };

  it("passes a well-configured domain and flags each gap with its own status", () => {
    expect(worstSignal(domainSignals(healthy))).toBe("PASS");
    const weak = domainSignals({ ...healthy, tlsDaysLeft: 10, hsts: false, dmarcPolicy: "none" });
    expect(Object.fromEntries(weak.map((s) => [s.key, s.status]))).toEqual({ TLS: "WARN", HSTS: "WARN", SPF: "PASS", DMARC: "WARN" });
    expect(worstSignal(weak)).toBe("WARN");
    const broken = domainSignals({ ...healthy, tlsDaysLeft: -3, dmarcPolicy: null });
    expect(broken.find((s) => s.key === "TLS")).toMatchObject({ status: "FAIL", detail: "Expired 3 days ago" });
    expect(worstSignal(broken)).toBe("FAIL");
  });

  it("only scans public hostnames and refuses private addresses", () => {
    expect(isScannableDomain("northwind.example")).toBe(true);
    for (const bad of ["localhost", "http://a.com", "a.com:8080", "a.com/x", "db.internal", "-a.com", "printer.local"]) expect(isScannableDomain(bad)).toBe(false);
    for (const ip of ["127.0.0.1", "10.2.3.4", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "0.0.0.0"]) expect(isPrivateAddress(ip)).toBe(true);
    for (const ip of ["93.184.216.34", "172.32.0.1", "2606:4700::1111"]) expect(isPrivateAddress(ip)).toBe(false);
  });
});

describe("CAIQ import", () => {
  const rows = parseCsv(fx("caiq-sample.csv"));

  it("parses quoted CSV with embedded commas and doubled quotes", () => {
    expect(parseCsv('a,"b, c","d ""e"""\r\n1,2,3\n')).toEqual([["a", "b, c", 'd "e"'], ["1", "2", "3"]]);
    expect(rows[2]![4]).toBe('Okta with WebAuthn enforced for all staff, "no exceptions"');
  });

  it("maps CCM question answers onto our controls and leaves unmapped ones out", () => {
    const responses = readCaiq(rows);
    expect(responses).toHaveLength(8);
    const mapped = Object.fromEntries(mapCaiq(responses, ["MFA", "ENCRYPTION_REST", "PENTEST", "IR_PLAN", "BACKGROUND_CHECKS", "SSO", "LOGGING"]).map((a) => [a.controlId, a.answer]));
    expect(mapped).toEqual({ MFA: "YES", ENCRYPTION_REST: "YES", PENTEST: "NO", IR_PLAN: "PARTIAL", BACKGROUND_CHECKS: "NA" });
    const mfa = mapCaiq(responses, ["MFA"])[0]!;
    expect(mfa.comment).toContain("From CAIQ IAM-14.1, IAM-14.2");
    expect(mfa.comment).toContain("IAM-14.1: Okta with WebAuthn");
  });

  it("returns nothing for a file without a Question ID header", () => {
    expect(readCaiq(parseCsv("name,value\nfoo,bar"))).toEqual([]);
  });
});

describe("cross-tenant benchmarks", () => {
  const caseFor = (tenantId: string, cycleDays: number) => ({ tenantId, tier: "STANDARD" as const, cycleDays });

  it("compares own medians with pooled peers once enough tenants contribute", () => {
    const cases = [caseFor("me", 10), caseFor("me", 20), caseFor("a", 4), caseFor("b", 6), caseFor("c", 8), caseFor("c", 30)];
    const result = benchmarks("me", cases, []);
    expect(result.cycleDaysByTier.STANDARD).toEqual({ yours: 15, peers: 7, peerTenants: 3 });
    expect(result.cycleDaysByTier.FAST_LANE).toEqual({ yours: null, peers: null, peerTenants: 0 });
  });

  it("hides peer figures that fewer than three other tenants could be read from", () => {
    const result = benchmarks("me", [caseFor("me", 10), caseFor("a", 4), caseFor("b", 6)], []);
    expect(result.cycleDaysByTier.STANDARD).toEqual({ yours: 10, peers: null, peerTenants: 2 });
  });

  it("reports the share of flagged clauses signed as written, per clause", () => {
    const clause = (tenantId: string, accepted: boolean) => ({ tenantId, key: "LIABILITY_CAP", title: "Liability cap", accepted });
    const result = benchmarks("me", [], [clause("me", true), clause("me", false), clause("a", false), clause("b", false), clause("c", true), clause("c", false)]);
    expect(result.clauseAcceptance).toEqual([{ key: "LIABILITY_CAP", title: "Liability cap", yours: 0.5, peers: 0.25, peerTenants: 3 }]);
  });
});

describe("SIG Lite import", () => {
  const sheet = parseCsv(["Ques Num,Question/Request,Response,Additional Information", "A.1,Is MFA required?,Yes,Okta for all staff", "A.2,MFA on admin consoles?,No,", "B.4,Encrypted at rest?,Yes,AES-256", "C.9,Unmapped,Yes,", "Header text,,,"].join("\n"));

  it("reads question numbers and responses, skipping rows that aren't questions", () => {
    expect(readSig(sheet).map((r) => [r.questionId, r.answer])).toEqual([["A.1", "YES"], ["A.2", "NO"], ["B.4", "YES"], ["C.9", "YES"]]);
  });

  it("maps answers through the organization's own mapping and combines mixed answers", () => {
    const mapped = mapSig(readSig(sheet), ["MFA", "ENCRYPTION_REST", "PENTEST"], { MFA: ["A.1", "A.2"], ENCRYPTION_REST: ["b.4"] });
    expect(mapped.map((m) => [m.controlId, m.answer])).toEqual([["MFA", "PARTIAL"], ["ENCRYPTION_REST", "YES"]]);
    expect(mapped[0]!.comment).toContain("From SIG Lite A.1, A.2");
  });

  it("reads a mapping sheet and reports controls it doesn't know", () => {
    const { mapping, unknown } = readSigMapping(parseCsv("question,control\nA.1,MFA\nA.2,mfa\nB.4,ENCRYPTION_REST\nC.1,TELEPATHY"), ["MFA", "ENCRYPTION_REST"]);
    expect(mapping).toEqual({ MFA: ["A.1", "A.2"], ENCRYPTION_REST: ["B.4"] });
    expect(unknown).toEqual(["TELEPATHY"]);
  });
});

describe("trust-center package files", () => {
  it("names evidence from the file name, then from the text", () => {
    expect(classifyEvidence("Acme_SOC2_Type2_2026.pdf", "")).toBe("SOC2");
    expect(classifyEvidence("acme-bridge-letter.pdf", "covers the period after our SOC 2 report")).toBe("BRIDGE_LETTER");
    expect(classifyEvidence("report.pdf", "Executive summary of the penetration test performed by Bishop Labs")).toBe("PENTEST");
    expect(classifyEvidence("cert.pdf", "CERTIFICATE OF LIABILITY INSURANCE ACORD 25")).toBe("INSURANCE");
    expect(classifyEvidence("ISO-IEC-27001-certificate.pdf", "")).toBe("ISO27001");
    expect(classifyEvidence("brochure.pdf", "Our product helps teams")).toBe("OTHER");
  });
});
