import type { Outcome } from "./types.js";

export interface RedlineSource {
  key: string;
  category: string;
  title: string;
  outcome: Outcome;
  status: string;
  rationale: string;
  suggestion: string | null;
  citation: { start: number; end: number; quote: string } | null;
}

export interface RedlineEntry {
  key: string;
  title: string;
  outcome: Outcome;
  original: string;
  proposed: string;
  rationale: string;
}

const REDLINE_CATEGORIES = ["LEGAL", "PRIVACY"];

/**
 * Open contract findings that quote the contract and carry playbook language, in document order.
 * Overlapping quotes keep the first finding so the redline never edits the same text twice.
 */
export function redlineEntries(findings: RedlineSource[]): RedlineEntry[] {
  const candidates = findings
    .filter((f) => REDLINE_CATEGORIES.includes(f.category) && f.status === "OPEN" && f.outcome !== "ACCEPTABLE" && f.citation && f.suggestion?.trim())
    .sort((a, b) => a.citation!.start - b.citation!.start);
  const entries: RedlineEntry[] = [];
  let lastEnd = -1;
  for (const f of candidates) {
    const c = f.citation!;
    if (c.start < lastEnd) continue;
    lastEnd = c.end;
    entries.push({ key: f.key, title: f.title, outcome: f.outcome, original: c.quote, proposed: f.suggestion!.trim(), rationale: f.rationale });
  }
  return entries;
}
