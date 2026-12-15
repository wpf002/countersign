import { CLAUSE_KEYS, LIMIT_FIELDS, outcomeChanges, playbookErrors, scorePlaybook, type GoldDocument, type Playbook } from "@countersign/core";
import { z } from "zod";
import { Prisma, type Role, type User } from "./db.js";
import { activePlaybook, goldCorpus, versionLabel } from "./lib/playbook-store.js";
import { HttpError, actorLabel, audit, isReviewer, type Ctx } from "./service.js";

const EDITOR_ROLES: Role[] = ["LEGAL", "ADMIN"];
const CLAUSE_TEXT_MAX = 2000;
const HISTORY_LIMIT = 50;
const UNIQUE_VIOLATION = "P2002";

const text = (max: number) => z.string().trim().min(1).max(max);
const limit = z.number().finite();

export const draftSchema = z
  .object({
    clauses: z
      .array(
        z
          .object({
            key: z.string().refine((k) => CLAUSE_KEYS.includes(k), "Unknown clause"),
            title: text(120),
            preferred: text(CLAUSE_TEXT_MAX),
            fallback: text(CLAUSE_TEXT_MAX),
            unacceptable: text(CLAUSE_TEXT_MAX),
            suggestion: text(CLAUSE_TEXT_MAX),
            enabled: z.boolean(),
          })
          .strict(),
      )
      .length(CLAUSE_KEYS.length),
    limits: z
      .object({
        liabilityCapMonths: limit,
        liabilityCapDollars: limit,
        breachNoticeHours: limit,
        breachNoticeMaxHours: limit,
        terminationNoticeDays: limit,
        renewalNoticeDays: limit,
        renewalNoticeMaxDays: limit,
        confidentialityYears: limit,
        cyberCoverage: limit,
        cyberCoverageMin: limit,
        uptimePercent: limit,
        uptimeMinPercent: limit,
        priceIncreasePercent: limit,
        priceIncreaseMaxPercent: limit,
        preferredLaw: z.array(z.string().trim().max(60)).max(20),
      })
      .strict(),
  })
  .strict();

export const publishSchema = draftSchema.extend({ note: text(500) }).strict();

export type Draft = z.infer<typeof draftSchema>;

const canEdit = (u: User) => EDITOR_ROLES.includes(u.role);

function requireReviewer(u: User) {
  if (!isReviewer(u)) throw new HttpError(403, "Reviewers only");
}
function requireEditor(u: User) {
  if (!canEdit(u)) throw new HttpError(403, "Legal or admin only");
}

/** Key order differs between Postgres jsonb and request bodies, so compare field by field. */
const canonical = (p: Draft) =>
  JSON.stringify({
    clauses: [...p.clauses].sort((x, y) => x.key.localeCompare(y.key)).map((c) => [c.key, c.title, c.preferred, c.fallback, c.unacceptable, c.suggestion, c.enabled]),
    limits: LIMIT_FIELDS.map((f) => p.limits[f.key]),
    law: p.limits.preferredLaw,
  });
const sameRules = (a: Draft, b: Draft) => canonical(a) === canonical(b);

export async function playbookView(ctx: Ctx, user: User) {
  requireReviewer(user);
  const active = await activePlaybook(ctx.db);
  const versions = await ctx.db.playbookVersion.findMany({
    orderBy: { number: "desc" },
    take: HISTORY_LIMIT,
    select: { number: true, note: true, publishedBy: true, createdAt: true, evaluation: true },
  });
  return {
    active,
    fields: LIMIT_FIELDS,
    canEdit: canEdit(user),
    versions: versions.map((v) => ({ ...v, version: versionLabel(v.number), evaluation: v.evaluation as { passes: boolean | null; precision: number | null; highSeverityRecall: number | null } | null })),
  };
}

export async function playbookVersion(ctx: Ctx, user: User, number: number) {
  requireReviewer(user);
  const v = await ctx.db.playbookVersion.findUnique({ where: { number } });
  if (!v) throw new HttpError(404, "Version not found");
  return { number: v.number, version: versionLabel(v.number), clauses: v.clauses, limits: v.limits };
}

function score(active: Playbook, draft: Draft, corpus: GoldDocument[]) {
  const candidate: Playbook = { version: "draft", ...draft };
  const before = scorePlaybook(active, corpus);
  const after = scorePlaybook(candidate, corpus);
  return { report: after.report, baseline: before.report, changes: outcomeChanges(before.outcomes, after.outcomes, corpus) };
}

/** Scores a draft against the gold set and lists the outcomes it would change. Saves nothing. */
export async function checkDraft(ctx: Ctx, user: User, draft: Draft) {
  requireEditor(user);
  const errors = playbookErrors(draft);
  const corpus = goldCorpus(ctx.env);
  if (errors.length || !corpus.length) return { errors, goldDocuments: corpus.length, report: null, baseline: null, changes: [] };
  return { errors, goldDocuments: corpus.length, ...score(await activePlaybook(ctx.db), draft, corpus) };
}

/** Publishes a new version. Refused when the draft is invalid or fails the gold-set bar. */
export async function publishDraft(ctx: Ctx, user: User, draft: Draft & { note: string }) {
  requireEditor(user);
  const errors = playbookErrors(draft);
  if (errors.length) throw new HttpError(400, errors.join(" "));
  const active = await activePlaybook(ctx.db);
  if (sameRules(active, draft)) throw new HttpError(400, "Nothing changed since the version in force.");
  const corpus = goldCorpus(ctx.env);
  const result = corpus.length ? score(active, draft, corpus) : null;
  if (result?.report.passes === false) {
    const misses = result.report.criticalMisses.length;
    throw new HttpError(422, misses ? `Gold-set check failed: ${misses} escalations would be missed.` : "Gold-set check failed: precision is below the bar.");
  }
  const number = (active.number ?? 0) + 1;
  const created = await ctx.db.playbookVersion
    .create({ data: { number, clauses: draft.clauses, limits: draft.limits, note: draft.note, evaluation: (result?.report ?? undefined) as never, publishedBy: actorLabel(user) } })
    .catch((e: unknown) => {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === UNIQUE_VIOLATION) throw new HttpError(409, "Someone published a newer version. Reload and check again.");
      throw e;
    });
  await audit(ctx, null, actorLabel(user), "playbook.published", { version: versionLabel(created.number), note: draft.note, changes: result?.changes.length ?? null });
  return { number: created.number, version: versionLabel(created.number) };
}
