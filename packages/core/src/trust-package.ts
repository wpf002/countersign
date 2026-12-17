import type { EvidenceType } from "./types.js";

/** Characters of extracted text read when the file name says nothing. Titles sit on the first pages. */
const SCAN_CHARS = 6000;

/** Checked in order: a bridge letter names SOC 2, so it must be tested before SOC 2. */
const RULES: readonly [EvidenceType, RegExp][] = [
  ["BRIDGE_LETTER", /bridge letter|gap letter/i],
  ["SOC2", /\bSOC\s?2\b|service organization control/i],
  ["ISO27001", /ISO([\s/]?IEC)?[\s_-]?27001/i],
  ["PENTEST", /penetration test|pen[\s_-]?test/i],
  ["INSURANCE", /certificate of (liability )?insurance|\bACORD\b|cyber liability/i],
  ["BCP", /business continuity|disaster recovery|\bBCP\b/i],
  ["DPA", /data processing (agreement|addendum)|\bDPA\b/i],
  ["MSA", /master (services|subscription) agreement|\bMSA\b/i],
];

const match = (text: string): EvidenceType | null => RULES.find(([, pattern]) => pattern.test(text))?.[0] ?? null;

/** Names the evidence a file from a trust-center package holds, from its name first, then its opening text. */
export function classifyEvidence(fileName: string, text: string): EvidenceType {
  return match(fileName.replace(/[_-]+/g, " ")) ?? match(text.slice(0, SCAN_CHARS)) ?? "OTHER";
}
