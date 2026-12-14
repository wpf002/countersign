import type { Finding, Me, Outcome, RequestDetail } from "@/lib/types";

export type Act = (fn: () => Promise<unknown>, ok?: string) => Promise<void>;
export type SetModal = (node: React.ReactNode) => void;
export interface PanelProps { r: RequestDetail; me: Me; open: boolean; act: Act; setModal: SetModal }

const CATEGORY_OWNERS: Record<string, string[]> = { LEGAL: ["LEGAL"], PRIVACY: ["PRIVACY", "LEGAL"], SECURITY: ["SECURITY"] };
export const canActOnFinding = (me: Me, category: string) => me.role === "ADMIN" || (CATEGORY_OWNERS[category] ?? []).includes(me.role);
export const canActOnTask = (me: Me, type: string) => me.role === "ADMIN" || me.role === type;
export const effectiveOutcome = (f: Finding): Outcome => f.reviewerOutcome ?? f.outcome;
export const outcomeClass = (o: Outcome) => `o-${o.toLowerCase()}`;
export const DAY_MS = 86_400_000;
export const NON_VENDOR_REVIEWS = ["PROCUREMENT", "FINANCE", "EXECUTIVE"];
