import type { Finding, Me, Outcome, RequestDetail } from "@/lib/types";

/** `predict` applies the expected result at once; the server reply replaces it, and a failure reloads. */
export type Act = (fn: () => Promise<unknown>, ok?: string, predict?: (r: RequestDetail) => RequestDetail) => Promise<void>;
export type SetModal = (node: React.ReactNode) => void;
export interface PanelProps { r: RequestDetail; me: Me; open: boolean; act: Act; setModal: SetModal }

const CATEGORY_OWNERS: Record<string, string[]> = { LEGAL: ["LEGAL"], PRIVACY: ["PRIVACY", "LEGAL"], SECURITY: ["SECURITY"] };
export const canActOnFinding = (me: Me, category: string) => me.role === "ADMIN" || (CATEGORY_OWNERS[category] ?? []).includes(me.role);
export const canActOnTask = (me: Me, type: string) => me.role === "ADMIN" || me.role === type;
export const effectiveOutcome = (f: Finding): Outcome => f.reviewerOutcome ?? f.outcome;
export const outcomeClass = (o: Outcome) => `o-${o.toLowerCase()}`;
export const DAY_MS = 86_400_000;
export const NON_VENDOR_REVIEWS = ["PROCUREMENT", "FINANCE", "EXECUTIVE"];

export interface FindingAction { action: "ACCEPT" | "RESOLVE" | "RECLASSIFY" | "REOPEN"; note?: string; outcome?: Outcome }

/** Mirrors the API's actOnFinding so the card changes before the round trip ends. */
export function predictFindingAction(r: RequestDetail, findingId: string, body: FindingAction, actor: string): RequestDetail {
  const change = (f: Finding): Finding => {
    if (f.id !== findingId) return f;
    if (body.action === "REOPEN") return { ...f, status: "OPEN", reviewerOutcome: null, resolutionNote: null, resolvedBy: null };
    const resolved = { ...f, resolutionNote: body.note ?? null, resolvedBy: actor };
    if (body.action === "ACCEPT") return { ...resolved, status: "ACCEPTED" };
    if (body.action === "RESOLVE") return { ...resolved, status: "RESOLVED" };
    const outcome = body.outcome ?? f.outcome;
    return { ...resolved, reviewerOutcome: outcome, status: outcome === "ESCALATE" ? "OPEN" : "OVERRIDDEN" };
  };
  return { ...r, findings: r.findings.map(change) };
}
