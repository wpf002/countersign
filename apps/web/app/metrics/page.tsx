"use client";

import { useEffect, useState } from "react";
import { api, days, humanize, pct } from "@/lib/api";
import { useRequireLogin } from "../ui";

interface Side { n: number; medianDays: number | null; medianReviewerMinutes: number | null; vendorWaitShare: number | null }
interface Row { tier: string; baseline: Side; live: Side; elapsedReduction: number | null; reviewerMinutesReduction: number | null; target: number; meetsTarget: boolean | null }
interface Metrics {
  comparison: Row[];
  buckets: Record<string, number>;
  vendorWaitShare: number | null;
  fastLaneShare: number | null;
  open: { reference: string; tier: string; ageDays: number }[];
  overdueTasks: number;
  counts: { total: number; closed: number; baseline: number };
  killCriteria: { vendorWaitOver60: boolean | null; fastLaneUnder30: boolean | null };
}
interface EvalSide { n: number; precision: number | null; recall: number | null; highSeverityRecall: number | null; exactAgreement: number | null; criticalMisses: { docId: string; key: string }[]; passes: boolean | null; bar: { highRecall: number; precision: number } }
interface Eval { offline: EvalSide | null; live: EvalSide | null; acceptance: { reviewed: number; agreed: number; rate: number | null; target: number }; missedByMachine: number }

const Verdict = ({ ok }: { ok: boolean | null }) =>
  ok === null ? <span className="badge b-ghost">Not Enough Data</span> : ok ? <span className="badge b-ok">On Target</span> : <span className="badge b-bad">Below Target</span>;

export default function MetricsPage() {
  const me = useRequireLogin();
  const [m, setM] = useState<Metrics | null>(null);
  const [e, setE] = useState<Eval | null>(null);
  useEffect(() => {
    if (!me) return;
    api<Metrics>("/metrics").then(setM);
    api<Eval>("/eval").then(setE);
  }, [me]);
  if (!me || !m) return <main className="page"><div className="empty">Loading…</div></main>;

  const totalBuckets = Object.values(m.buckets).reduce((a, b) => a + b, 0) || 1;
  const segs = [
    ["ACTIVE_REVIEW", "c-active", "Active review"],
    ["INTERNAL_QUEUE", "c-queue", "Internal queue"],
    ["VENDOR_WAIT", "c-vendor", "Vendor wait"],
    ["APPROVAL_QUEUE", "c-approval", "Final sign-off"],
  ] as const;

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>Is It Working?</h1>
          <p className="sub">
            Live cases against the {m.counts.baseline}-case baseline. Targets from the PoC plan: Fast Lane −40%, everything else −20%.
          </p>
        </div>
      </div>

      <section className="card" style={{ marginBottom: 20 }}>
        <div className="card-head">
          <h2>Time To Approve</h2>
          <span className="muted small">Median days, closed cases only</span>
        </div>
        <table>
          <thead>
            <tr>
              <th>Tier</th>
              <th className="num">Baseline</th>
              <th className="num">Live</th>
              <th className="num">Change</th>
              <th className="num">Reviewer Min · Before → Now</th>
              <th>Target</th>
            </tr>
          </thead>
          <tbody>
            {m.comparison.map((c) => (
              <tr key={c.tier}>
                <td style={{ fontWeight: c.tier === "ALL" ? 600 : 400 }}>{c.tier === "ALL" ? "All Tiers" : humanize(c.tier)}</td>
                <td className="num">{c.baseline.medianDays != null ? days(c.baseline.medianDays) : "–"} <span className="muted small">n={c.baseline.n}</span></td>
                <td className="num">{c.live.medianDays != null ? days(c.live.medianDays) : "–"} <span className="muted small">n={c.live.n}</span></td>
                <td className="num" style={{ color: c.elapsedReduction != null && c.elapsedReduction > 0 ? "var(--verdigris)" : undefined, fontWeight: 600 }}>
                  {c.elapsedReduction != null ? `−${pct(c.elapsedReduction)}` : "–"}
                </td>
                <td className="num">
                  {c.baseline.medianReviewerMinutes != null ? Math.round(c.baseline.medianReviewerMinutes) : "–"} → {c.live.medianReviewerMinutes != null ? Math.round(c.live.medianReviewerMinutes) : "–"}
                </td>
                <td>{c.tier === "ALL" ? <span className="muted small">–</span> : <Verdict ok={c.meetsTarget} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {m.counts.closed < 15 && (
          <p className="card-pad muted small" style={{ borderTop: "1px solid var(--line)" }}>
            {m.counts.closed} closed so far. The pilot plan calls for 15–20 live cases before reading these numbers as a result.
          </p>
        )}
      </section>

      <div className="grid-2">
        <section className="card card-pad stack">
          <h2>Where Time Goes, All Cases</h2>
          <div className="bar">
            {segs.map(([k, c]) => (
              <span key={k} className={c} style={{ width: `${((m.buckets[k] ?? 0) / totalBuckets) * 100}%` }} />
            ))}
          </div>
          <div className="legend">
            {segs.map(([k, c, l]) => (
              <span key={k}>
                <i className={c} />
                {l} {pct((m.buckets[k] ?? 0) / totalBuckets)}
              </span>
            ))}
          </div>
          <div className="divider" />
          <h3>Kill Criteria</h3>
          <div className="spread small">
            <span>Vendor wait over 60% of elapsed time</span>
            {m.killCriteria.vendorWaitOver60 ? <span className="badge b-bad">Tripped · {pct(m.vendorWaitShare)}</span> : <span className="badge b-ok">Clear · {pct(m.vendorWaitShare)}</span>}
          </div>
          <div className="spread small">
            <span>Fast Lane under 30% of volume</span>
            {m.killCriteria.fastLaneUnder30 ? <span className="badge b-bad">Tripped · {pct(m.fastLaneShare)}</span> : <span className="badge b-ok">Clear · {pct(m.fastLaneShare)}</span>}
          </div>
        </section>

        <section className="card card-pad stack">
          <h2>Review Quality</h2>
          {e?.offline && (
            <div className="stack" style={{ gap: 6 }}>
              <div className="spread">
                <h3>Gold Set ({e.offline.n} Clause Labels)</h3>
                <Verdict ok={e.offline.passes} />
              </div>
              <Line label="High-severity recall" v={e.offline.highSeverityRecall} target={e.offline.bar.highRecall} />
              <Line label="Precision" v={e.offline.precision} target={e.offline.bar.precision} />
              <Line label="Exact outcome match" v={e.offline.exactAgreement} />
              <div className="spread small"><span>Critical misses</span><strong>{e.offline.criticalMisses.length}</strong></div>
            </div>
          )}
          {e && (
            <>
              <div className="divider" />
              <div className="spread">
                <h3>Live Reviewer Agreement</h3>
                <Verdict ok={e.acceptance.rate == null ? null : e.acceptance.rate >= e.acceptance.target} />
              </div>
              <Line label={`Findings kept as-is (${e.acceptance.agreed}/${e.acceptance.reviewed})`} v={e.acceptance.rate} target={e.acceptance.target} />
              {e.live && <Line label="High-severity recall vs. reviewers" v={e.live.highSeverityRecall} target={0.9} />}
              <div className="spread small"><span>Issues reviewers added that the machine missed</span><strong>{e.missedByMachine}</strong></div>
            </>
          )}
        </section>
      </div>
    </main>
  );
}

function Line({ label, v, target }: { label: string; v: number | null; target?: number }) {
  const ok = v != null && target != null ? v >= target : null;
  return (
    <div className="spread small">
      <span>{label}</span>
      <span>
        <strong style={{ color: ok === false ? "var(--seal)" : ok ? "var(--verdigris)" : undefined }}>{pct(v)}</strong>
        {target != null && <span className="muted"> / {pct(target)}</span>}
      </span>
    </div>
  );
}
