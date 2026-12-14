"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, days, humanize, pct } from "@/lib/api";
import type { ListRow } from "@/lib/types";
import { StatusBadge, TierBadge, isReviewer, useRequireLogin } from "./ui";

interface Metrics {
  comparison: { tier: string; baseline: { medianDays: number | null }; live: { medianDays: number | null; n: number }; elapsedReduction: number | null }[];
  fastLaneShare: number | null;
  overdueTasks: number;
}

export default function Home() {
  const me = useRequireLogin();
  const router = useRouter();
  const [rows, setRows] = useState<ListRow[] | null>(null);
  const [m, setM] = useState<Metrics | null>(null);
  const [filter, setFilter] = useState<"open" | "closed" | "all">("open");

  useEffect(() => {
    if (!me) return;
    api<ListRow[]>("/requests").then(setRows);
    if (isReviewer(me)) api<Metrics>("/metrics").then(setM);
  }, [me]);

  if (!me) return null;
  const shown = (rows ?? []).filter((r) => (filter === "all" ? true : filter === "open" ? r.status === "IN_REVIEW" : r.status !== "IN_REVIEW"));
  const all = m?.comparison.find((c) => c.tier === "ALL");
  const open = (rows ?? []).filter((r) => r.status === "IN_REVIEW");

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>{isReviewer(me) ? "Vendor Requests" : "My Requests"}</h1>
          <p className="sub">{isReviewer(me) ? "Every vendor in flight, with who it's waiting on." : "Track where your vendors are in review."}</p>
        </div>
        <Link href="/requests/new" className="btn primary">
          New Request
        </Link>
      </div>

      {isReviewer(me) && m && (
        <section className="grid-kpi">
          <div className="card kpi">
            <div className="label">In Review</div>
            <div className="value">{open.length}</div>
            <div className="note">{open.filter((r) => r.tasks.some((t) => t.status === "WAITING_VENDOR")).length} waiting on vendor</div>
          </div>
          <div className="card kpi">
            <div className="label">Median Time To Approve</div>
            <div className="value">{all?.live.medianDays != null ? days(all.live.medianDays) : "–"}</div>
            <div className="note">Baseline {all?.baseline.medianDays != null ? days(all.baseline.medianDays) : "–"} · {all?.live.n ?? 0} closed</div>
          </div>
          <div className="card kpi">
            <div className="label">Fast Lane Share</div>
            <div className="value">{pct(m.fastLaneShare)}</div>
            <div className="note">Needs 30%+ to pay off</div>
          </div>
          <div className="card kpi">
            <div className="label">Overdue Reviews</div>
            <div className="value" style={{ color: m.overdueTasks ? "var(--seal)" : undefined }}>
              {m.overdueTasks}
            </div>
            <div className="note">Past SLA, not waiting on vendor</div>
          </div>
        </section>
      )}

      <div className="card">
        <div className="card-head">
          <div className="tabs" role="tablist">
            {(["open", "closed", "all"] as const).map((f) => (
              <button key={f} className={`tab ${filter === f ? "on" : ""}`} onClick={() => setFilter(f)} role="tab" aria-selected={filter === f}>
                {humanize(f)}
              </button>
            ))}
          </div>
          <span className="muted small">{shown.length} shown</span>
        </div>
        {rows === null ? (
          <div className="empty">Loading…</div>
        ) : shown.length === 0 ? (
          <div className="empty">Nothing here. Start with New Request.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Vendor</th>
                <th>Tier</th>
                <th>Reviews</th>
                <th className="num">Escalations</th>
                <th className="num">Age</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className="link" onClick={() => router.push(`/requests/${r.id}`)}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{r.vendor}</div>
                    <div className="muted small">
                      <span className="mono">{r.reference}</span> · {r.service}
                    </div>
                  </td>
                  <td>
                    <TierBadge tier={r.tier} />
                  </td>
                  <td>
                    <div className="pills">
                      {r.tasks.map((t) => (
                        <span
                          key={t.type}
                          title={`${humanize(t.type)}: ${humanize(t.status)}`}
                          className={`pill ${t.status === "DONE" ? "done" : t.overdue ? "late" : t.status === "WAITING_VENDOR" ? "wait" : t.status === "ACTIVE" ? "active" : ""}`}
                        >
                          {humanize(t.type)}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="num">{r.openEscalations ? <span className="badge b-bad">{r.openEscalations}</span> : <span className="muted">0</span>}</td>
                  <td className="num">
                    {days(r.elapsedDays)}
                    {r.vendorWaitDays > 0.04 && <div className="muted small">{days(r.vendorWaitDays)} vendor</div>}
                  </td>
                  <td>
                    <StatusBadge status={r.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </main>
  );
}
