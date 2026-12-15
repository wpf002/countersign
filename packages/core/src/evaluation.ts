import { reviewContract, type ReviewContext } from "./contract.js";
import type { Playbook } from "./playbook.js";
import type { Outcome } from "./types.js";

export interface Label {
  docId: string;
  key: string;
  outcome: Outcome;
}

export interface EvalReport {
  n: number;
  /** flag = outcome other than ACCEPTABLE */
  precision: number | null;
  recall: number | null;
  /** recall on gold ESCALATE items only */
  highSeverityRecall: number | null;
  exactAgreement: number | null;
  /** gold ESCALATE predicted ACCEPTABLE: the misses that matter */
  criticalMisses: { docId: string; key: string; predicted: Outcome; gold: Outcome }[];
  falsePositives: { docId: string; key: string; predicted: Outcome; gold: Outcome }[];
  perKey: Record<string, { tp: number; fp: number; fn: number; tn: number }>;
  bar: { highRecall: number; precision: number };
  passes: boolean | null;
}

const ratio = (a: number, b: number) => (b ? a / b : null);

/** Scores predictions against reviewer-labelled gold findings. */
export function evaluate(predicted: Label[], gold: Label[], bar = { highRecall: 0.9, precision: 0.7 }): EvalReport {
  const pred = new Map(predicted.map((p) => [`${p.docId}::${p.key}`, p.outcome]));
  let tp = 0, fp = 0, fn = 0, exact = 0, highTotal = 0, highHit = 0;
  const perKey: EvalReport["perKey"] = {};
  const criticalMisses: EvalReport["criticalMisses"] = [];
  const falsePositives: EvalReport["falsePositives"] = [];

  for (const g of gold) {
    const p = pred.get(`${g.docId}::${g.key}`) ?? "ACCEPTABLE";
    const k = (perKey[g.key] ??= { tp: 0, fp: 0, fn: 0, tn: 0 });
    const pf = p !== "ACCEPTABLE";
    const gf = g.outcome !== "ACCEPTABLE";
    if (pf && gf) (tp++, k.tp++);
    else if (pf && !gf) (fp++, k.fp++, falsePositives.push({ docId: g.docId, key: g.key, predicted: p, gold: g.outcome }));
    else if (!pf && gf) (fn++, k.fn++);
    else k.tn++;
    if (p === g.outcome) exact++;
    if (g.outcome === "ESCALATE") {
      highTotal++;
      if (pf) highHit++;
      if (!pf) criticalMisses.push({ docId: g.docId, key: g.key, predicted: p, gold: g.outcome });
    }
  }

  const precision = ratio(tp, tp + fp);
  const highSeverityRecall = ratio(highHit, highTotal);
  return {
    n: gold.length,
    precision,
    recall: ratio(tp, tp + fn),
    highSeverityRecall,
    exactAgreement: ratio(exact, gold.length),
    criticalMisses,
    falsePositives,
    perKey,
    bar,
    passes: precision == null || highSeverityRecall == null ? null : highSeverityRecall >= bar.highRecall && precision >= bar.precision && criticalMisses.length === 0,
  };
}

export interface GoldDocument {
  docId: string;
  text: string;
  context: ReviewContext;
  labels: Record<string, Outcome>;
}

export type OutcomeGrid = Record<string, Record<string, Outcome>>;

export interface OutcomeChange {
  docId: string;
  key: string;
  before: Outcome;
  after: Outcome;
  gold: Outcome | null;
}

/** Runs the playbook over a labelled corpus and scores it against the labels. */
export function scorePlaybook(playbook: Playbook, corpus: GoldDocument[]): { report: EvalReport; outcomes: OutcomeGrid } {
  const gold: Label[] = [];
  const predicted: Label[] = [];
  const outcomes: OutcomeGrid = {};
  for (const doc of corpus) {
    for (const [key, outcome] of Object.entries(doc.labels)) gold.push({ docId: doc.docId, key, outcome });
    const row: Record<string, Outcome> = {};
    for (const f of reviewContract(doc.text, doc.context, playbook)) {
      predicted.push({ docId: doc.docId, key: f.key, outcome: f.outcome });
      row[f.key] = f.outcome;
    }
    outcomes[doc.docId] = row;
  }
  return { report: evaluate(predicted, gold), outcomes };
}

/** Findings whose outcome differs between two runs over the same corpus. */
export function outcomeChanges(before: OutcomeGrid, after: OutcomeGrid, corpus: GoldDocument[]): OutcomeChange[] {
  const changes: OutcomeChange[] = [];
  for (const doc of corpus) {
    const keys = new Set([...Object.keys(before[doc.docId] ?? {}), ...Object.keys(after[doc.docId] ?? {})]);
    for (const key of keys) {
      const was = before[doc.docId]?.[key] ?? "ACCEPTABLE";
      const now = after[doc.docId]?.[key] ?? "ACCEPTABLE";
      if (was !== now) changes.push({ docId: doc.docId, key, before: was, after: now, gold: doc.labels[key] ?? null });
    }
  }
  return changes;
}
