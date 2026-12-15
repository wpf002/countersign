import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_PLAYBOOK, type ClauseDef, type GoldDocument, type Outcome, type Playbook, type PlaybookLimits, type Tier } from "@countersign/core";
import type { Db } from "../db.js";
import type { Env } from "../env.js";

const GOLD_FILE = "gold-labels.json";
const DEFAULT_CONTEXT = { tier: "STANDARD" as Tier, personalData: true };

export const versionLabel = (number: number) => `msa-playbook-v${number}`;

/** The highest published version, or the built-in playbook before anything is published. */
export async function activePlaybook(db: Db): Promise<Playbook & { number: number | null }> {
  const latest = await db.playbookVersion.findFirst({ orderBy: { number: "desc" } });
  if (!latest) return { ...DEFAULT_PLAYBOOK, number: null };
  return { version: versionLabel(latest.number), number: latest.number, clauses: latest.clauses as unknown as ClauseDef[], limits: latest.limits as unknown as PlaybookLimits };
}

function fixturesDir(env: Env): string {
  return env.FIXTURES_DIR ?? join(dirname(fileURLToPath(import.meta.url)), "../../../../fixtures");
}

/** Reviewer-labelled contracts the playbook is scored against. Empty when no gold set is installed. */
export function goldCorpus(env: Env): GoldDocument[] {
  const dir = fixturesDir(env);
  if (!existsSync(join(dir, GOLD_FILE))) return [];
  const gold = JSON.parse(readFileSync(join(dir, GOLD_FILE), "utf8")) as {
    documents: Record<string, Record<string, Outcome>>;
    contexts?: Record<string, { tier: Tier; personalData: boolean }>;
  };
  return Object.entries(gold.documents).map(([docId, labels]) => ({
    docId,
    text: readFileSync(join(dir, `${docId}.txt`), "utf8"),
    context: gold.contexts?.[docId] ?? DEFAULT_CONTEXT,
    labels,
  }));
}
