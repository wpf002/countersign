import type { EvidenceType } from "./types.js";

/** Evidence that lapses and has to be replaced by the vendor on a schedule. */
export const RENEWABLE_EVIDENCE: readonly EvidenceType[] = ["SOC2", "ISO27001", "INSURANCE", "PENTEST", "BRIDGE_LETTER"];

/** Days before expiry at which the vendor is asked (stage 1), then reminded (stages 2 and 3). */
export const RENEWAL_STAGE_DAYS = [60, 30, 7] as const;

const DAY_MS = 86_400_000;

export type RenewalAction = "REQUEST" | "REMIND" | null;

/** Highest stage whose threshold has been reached; 0 while expiry is further out than the first threshold. */
export function renewalStage(expiresAt: Date, now: Date): number {
  const daysLeft = Math.floor((expiresAt.getTime() - now.getTime()) / DAY_MS);
  return RENEWAL_STAGE_DAYS.filter((threshold) => daysLeft <= threshold).length;
}

/** What the sweep should send for one expiring document, given the stage already sent. */
export function renewalAction(expiresAt: Date, now: Date, sentStage: number): RenewalAction {
  const due = renewalStage(expiresAt, now);
  if (due <= sentStage) return null;
  return sentStage === 0 ? "REQUEST" : "REMIND";
}
