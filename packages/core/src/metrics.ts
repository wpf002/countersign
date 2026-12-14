import type { Tier } from "./types.js";

export type TaskStatus = "QUEUED" | "ACTIVE" | "WAITING_VENDOR" | "DONE";
export type Bucket = "INTERNAL_QUEUE" | "ACTIVE_REVIEW" | "VENDOR_WAIT" | "APPROVAL_QUEUE";

export interface StatusEvent {
  taskId: string;
  at: Date | string;
  status: TaskStatus;
}

export interface CycleInput {
  submittedAt: Date | string;
  /** final approval/rejection time; null = still open */
  closedAt: Date | string | null;
  now?: Date | string;
  events: StatusEvent[];
  /** tasks that can't start until every other task is done (e.g. executive sign-off) */
  deferredTaskIds?: string[];
}

export interface CycleBreakdown {
  elapsedMs: number;
  buckets: Record<Bucket, number>;
  perTask: Record<string, { queueMs: number; activeMs: number; vendorMs: number }>;
}

const ms = (d: Date | string) => (typeof d === "string" ? new Date(d).getTime() : d.getTime());

/**
 * Splits elapsed time into one bucket per instant, so buckets always sum to elapsed.
 * Priority: someone actively reviewing > any task sitting in an internal queue >
 * everything open is waiting on the vendor > all reviews done, waiting on final sign-off.
 * Time before the first task exists counts as internal queue (triage).
 */
export function cycleBreakdown(input: CycleInput): CycleBreakdown {
  const start = ms(input.submittedAt);
  const end = input.closedAt ? ms(input.closedAt) : ms(input.now ?? new Date());
  const events = [...input.events].map((e) => ({ ...e, t: ms(e.at) })).sort((a, b) => a.t - b.t);

  const state = new Map<string, TaskStatus>();
  const perTask: CycleBreakdown["perTask"] = {};
  const buckets: Record<Bucket, number> = { INTERNAL_QUEUE: 0, ACTIVE_REVIEW: 0, VENDOR_WAIT: 0, APPROVAL_QUEUE: 0 };

  const deferred = new Set(input.deferredTaskIds ?? []);
  const classify = (): Bucket => {
    const othersOpen = [...state].some(([id, st]) => !deferred.has(id) && st !== "DONE");
    const vals = [...state].filter(([id]) => !(deferred.has(id) && othersOpen)).map(([, st]) => st);
    if (!vals.length) return "INTERNAL_QUEUE";
    if (vals.includes("ACTIVE")) return "ACTIVE_REVIEW";
    if (vals.includes("QUEUED")) return "INTERNAL_QUEUE";
    if (vals.includes("WAITING_VENDOR")) return "VENDOR_WAIT";
    return "APPROVAL_QUEUE";
  };
  const advance = (from: number, to: number) => {
    const span = Math.max(0, Math.min(to, end) - Math.max(from, start));
    if (!span) return;
    buckets[classify()] += span;
    for (const [id, st] of state) {
      const p = (perTask[id] ??= { queueMs: 0, activeMs: 0, vendorMs: 0 });
      if (st === "QUEUED") p.queueMs += span;
      if (st === "ACTIVE") p.activeMs += span;
      if (st === "WAITING_VENDOR") p.vendorMs += span;
    }
  };

  let cursor = start;
  for (const e of events) {
    if (e.t > cursor) {
      advance(cursor, e.t);
      cursor = e.t;
    }
    state.set(e.taskId, e.status);
  }
  advance(cursor, end);
  return { elapsedMs: Math.max(0, end - start), buckets, perTask };
}

export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const idx = (s.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return s[lo]! + (s[hi]! - s[lo]!) * (idx - lo);
}

export const median = (v: number[]) => percentile(v, 0.5);

export interface CaseSample {
  tier: Tier;
  elapsedDays: number;
  vendorWaitDays?: number;
  reviewerMinutes?: number;
  clarificationRounds?: number;
}

export interface TierComparison {
  tier: Tier | "ALL";
  baseline: { n: number; medianDays: number | null; medianReviewerMinutes: number | null; vendorWaitShare: number | null };
  live: { n: number; medianDays: number | null; medianReviewerMinutes: number | null; vendorWaitShare: number | null };
  elapsedReduction: number | null;
  reviewerMinutesReduction: number | null;
  /** target from the PoC plan: Fast Lane -40%, others -20% */
  target: number;
  meetsTarget: boolean | null;
}

function summarize(c: CaseSample[]) {
  const days = c.map((x) => x.elapsedDays);
  const mins = c.flatMap((x) => (x.reviewerMinutes != null ? [x.reviewerMinutes] : []));
  const total = days.reduce((a, b) => a + b, 0);
  const wait = c.reduce((a, x) => a + (x.vendorWaitDays ?? 0), 0);
  return {
    n: c.length,
    medianDays: median(days),
    medianReviewerMinutes: median(mins),
    vendorWaitShare: total > 0 && c.some((x) => x.vendorWaitDays != null) ? wait / total : null,
  };
}

const reduction = (before: number | null, after: number | null) =>
  before && after != null && before > 0 ? (before - after) / before : null;

export function compareToBaseline(baseline: CaseSample[], live: CaseSample[]): TierComparison[] {
  const groups: (Tier | "ALL")[] = ["ALL", "FAST_LANE", "STANDARD", "ELEVATED"];
  return groups.map((tier) => {
    const b = summarize(tier === "ALL" ? baseline : baseline.filter((x) => x.tier === tier));
    const l = summarize(tier === "ALL" ? live : live.filter((x) => x.tier === tier));
    const target = tier === "FAST_LANE" ? 0.4 : 0.2;
    const red = reduction(b.medianDays, l.medianDays);
    return {
      tier,
      baseline: b,
      live: l,
      elapsedReduction: red,
      reviewerMinutesReduction: reduction(b.medianReviewerMinutes, l.medianReviewerMinutes),
      target,
      meetsTarget: red == null ? null : red >= target,
    };
  });
}
