"use client";

import { useEffect, useState } from "react";
import { api, days, humanize, pct } from "@/lib/api";
import { Empty, Skeleton } from "@/components/primitives";
import { CycleBar } from "@/components/request/rail";
import { useRequireLogin } from "@/components/session";
import { PeerBenchmarks } from "../../components/peer-benchmarks";

interface Side { n: number; medianDays: number | null; medianReviewerMinutes: number | null; vendorWaitShare: number | null }
interface Row { tier: string; baseline: Side; live: Side; elapsedReduction: number | null; reviewerMinutesReduction: number | null; target: number; meetsTarget: boolean | null }
interface Metrics {
  comparison: Row[];
  buckets: Record<string, number>;
  vendorWaitShare: number | null;
  fastLaneShare: number | null;
  overdueTasks: number;
  counts: { total: number; closed: number; baseline: number };
  killCriteria: { vendorWaitOver60: boolean | null; fastLaneUnder30: boolean | null };
}
interface EvalSide { n: number; precision: number | null; recall: number | null; highSeverityRecall: number | null; exactAgreement: number | null; criticalMisses: { docId: string; key: string }[]; passes: boolean | null; bar: { highRecall: number; precision: number } }
interface Eval { offline: EvalSide | null; live: EvalSide | null; acceptance: { reviewed: number; agreed: number; rate: number | null; target: number }; missedByMachine: number }

const MIN_LIVE_CASES = 15;
const LIVE_RECALL_TARGET = 0.9;

const Verdict = ({ ok }: { ok: boolean | null }) =>
  ok === null ? <span className="badge b-ghost">Not Enough Data</span> : ok ? <span className="badge b-ok">On Target</span> : <span className="badge b-risk">Below Target</span>;

export default function MetricsPage() {
  const me = useRequireLogin();
  const [m, setM] = useState<Metrics | null>(null);
  const [e, setE] = useState<Eval | null>(null);
  useEffect(() => {
    if (!me) return;
    api<Metrics>("/metrics").then(setM);
    api<Eval>("/eval").then(setE);
  }, [me]);
  if (!me) return null;

  return (
    <main className="page">
      <div className="page-head">
        <h1>Metrics</h1>
        {m && (
          <span className="muted small tnum">
            {m.counts.closed} Closed · {m.counts.baseline} Baseline Cases
          </span>
        )}
      </div>
      {!m ? (
        <div className="card">
          <Skeleton rows={6} />
        </div>
      ) : (
        <div className="stack" style={{ gap: 20 }}>
          <TimeToApprove m={m} />
          <div className="split">
            <section className="card card-pad stack">
              <h2>Where Time Goes</h2>
              <CycleBar buckets={m.buckets} total={Object.values(m.buckets).reduce((a, b) => a + b, 0)} />
              <div className="divider" />
              <h3>Kill Criteria</h3>
              <Kill label="Vendor Wait Over 60%" tripped={m.killCriteria.vendorWaitOver60} value={m.vendorWaitShare} />
              <Kill label="Fast Lane Under 30%" tripped={m.killCriteria.fastLaneUnder30} value={m.fastLaneShare} />
            </section>
            <Quality e={e} />
          </div>
          <PeerBenchmarks />
        </div>
      )}
    </main>
  );
}

function TimeToApprove({ m }: { m: Metrics }) {
  const tiers = m.comparison;
  const max = Math.max(1, ...tiers.flatMap((c) => [c.baseline.medianDays ?? 0, c.live.medianDays ?? 0]));
  return (
    <section className="card">
      <div className="card-head">
        <h2>Time To Approve</h2>
        <div className="legend" style={{ marginTop: 0, display: "flex", gap: 16 }}>
          <div>
            <i style={{ background: "var(--border-strong)" }} />
            Baseline
          </div>
          <div>
            <i style={{ background: "var(--accent)" }} />
            Live
          </div>
        </div>
      </div>
      <div className="card-pad stack" style={{ gap: 20 }}>
        {tiers.map((c) => (
          <div key={c.tier} className="compare">
            <div>
              <div className="strong">{c.tier === "ALL" ? "All Tiers" : humanize(c.tier)}</div>
              <div className="muted small">{c.tier === "ALL" ? `${c.live.n} live` : `Target −${pct(c.target)}`}</div>
            </div>
            <div className="bars" role="img" aria-label={`Baseline ${c.baseline.medianDays != null ? days(c.baseline.medianDays) : "no data"}, live ${c.live.medianDays != null ? days(c.live.medianDays) : "no data"}`}>
              <span className="base" style={{ width: `${((c.baseline.medianDays ?? 0) / max) * 100}%` }} />
              <span className="live" style={{ width: `${((c.live.medianDays ?? 0) / max) * 100}%`, animationDelay: "80ms" }} />
              <span className="small muted tnum" style={{ height: "auto", animation: "none" }}>
                {c.baseline.medianDays != null ? days(c.baseline.medianDays) : "–"} → {c.live.medianDays != null ? days(c.live.medianDays) : "–"} · reviewer min {c.baseline.medianReviewerMinutes != null ? Math.round(c.baseline.medianReviewerMinutes) : "–"} →{" "}
                {c.live.medianReviewerMinutes != null ? Math.round(c.live.medianReviewerMinutes) : "–"}
              </span>
            </div>
            <div className="stack-sm" style={{ alignItems: "flex-end" }}>
              <span className="delta" style={{ color: c.elapsedReduction != null && c.elapsedReduction > 0 ? "var(--ok)" : undefined }}>
                {c.elapsedReduction != null ? `−${pct(c.elapsedReduction)}` : "–"}
              </span>
              {c.tier !== "ALL" && <Verdict ok={c.meetsTarget} />}
            </div>
          </div>
        ))}
      </div>
      {m.counts.closed < MIN_LIVE_CASES && (
        <div className="card-foot" style={{ justifyContent: "flex-start" }}>
          <span className="small muted">
            {m.counts.closed} of {MIN_LIVE_CASES} live cases needed to read this as a result
          </span>
        </div>
      )}
    </section>
  );
}

function Kill({ label, tripped, value }: { label: string; tripped: boolean | null; value: number | null }) {
  return (
    <div className="spread">
      <span>{label}</span>
      <span className={`badge ${tripped ? "b-risk" : "b-ok"}`}>
        {tripped ? "Tripped" : "Clear"} · {pct(value)}
      </span>
    </div>
  );
}

function Quality({ e }: { e: Eval | null }) {
  if (!e)
    return (
      <section className="card">
        <Skeleton />
      </section>
    );
  return (
    <section className="card card-pad stack">
      <h2>Review Quality</h2>
      {e.offline ? (
        <div className="stack">
          <div className="spread">
            <h3>Gold Set · {e.offline.n} Labels</h3>
            <Verdict ok={e.offline.passes} />
          </div>
          <Meter label="High-Severity Recall" v={e.offline.highSeverityRecall} target={e.offline.bar.highRecall} />
          <Meter label="Precision" v={e.offline.precision} target={e.offline.bar.precision} />
          <Meter label="Exact Outcome Match" v={e.offline.exactAgreement} />
          <div className="spread small">
            <span>Critical Misses</span>
            <span className={`strong ${e.offline.criticalMisses.length ? "" : "muted"}`} style={{ color: e.offline.criticalMisses.length ? "var(--risk)" : undefined }}>
              {e.offline.criticalMisses.length}
            </span>
          </div>
        </div>
      ) : (
        <Empty icon="chart" title="No Gold Set Loaded" />
      )}
      <div className="divider" />
      <div className="spread">
        <h3>Live Agreement</h3>
        <Verdict ok={e.acceptance.rate == null ? null : e.acceptance.rate >= e.acceptance.target} />
      </div>
      <Meter label={`Kept As-Is · ${e.acceptance.agreed}/${e.acceptance.reviewed}`} v={e.acceptance.rate} target={e.acceptance.target} />
      {e.live && <Meter label="High-Severity Recall" v={e.live.highSeverityRecall} target={LIVE_RECALL_TARGET} />}
      <div className="spread small">
        <span>Reviewer-Added Misses</span>
        <span className="strong">{e.missedByMachine}</span>
      </div>
    </section>
  );
}

function Meter({ label, v, target }: { label: string; v: number | null; target?: number }) {
  const ok = v != null && target != null ? v >= target : null;
  return (
    <div className={`meter ${ok === true ? "ok" : ok === false ? "bad" : ""}`}>
      <span className="small">{label}</span>
      <span className="small">
        <span className="value">{pct(v)}</span>
        {target != null && <span className="muted"> / {pct(target)}</span>}
      </span>
      <div className="track" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={v != null ? Math.round(v * 100) : undefined} aria-label={label}>
        <span className="fill" style={{ width: `${(v ?? 0) * 100}%` }} />
        {target != null && <span className="target" style={{ left: `${target * 100}%` }} title={`Target ${pct(target)}`} />}
      </div>
    </div>
  );
}
