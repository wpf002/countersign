"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, days, pct } from "@/lib/api";
import type { ListRow } from "@/lib/types";
import { Icon } from "@/components/icons";
import { Empty, Lanes, Monogram, Skeleton, StatusBadge, TierMark, useUrlParam } from "@/components/primitives";
import { isReviewer, useRequireLogin } from "@/components/session";

interface Metrics {
  comparison: { tier: string; baseline: { medianDays: number | null }; live: { medianDays: number | null; n: number }; elapsedReduction: number | null }[];
  fastLaneShare: number | null;
  overdueTasks: number;
}

const FILTER_KEYS = ["open", "closed", "all"] as const;
type Filter = (typeof FILTER_KEYS)[number];
const FILTERS: [Filter, string][] = [
  ["open", "Open"],
  ["closed", "Closed"],
  ["all", "All"],
];
const VENDOR_WAIT_SHOWN_DAYS = 0.04;
const FAST_LANE_TARGET = 0.3;

export default function Requests() {
  const me = useRequireLogin();
  const [rows, setRows] = useState<ListRow[] | null>(null);
  const [m, setM] = useState<Metrics | null>(null);
  const [filter, setFilter] = useUrlParam<Filter>("show", FILTER_KEYS, "open");

  useEffect(() => {
    if (!me) return;
    api<ListRow[]>("/requests").then(setRows);
    if (isReviewer(me)) api<Metrics>("/metrics").then(setM);
  }, [me]);

  if (!me) return null;
  const reviewer = isReviewer(me);
  const open = (rows ?? []).filter((r) => r.status === "IN_REVIEW");
  const shown = (rows ?? []).filter((r) => (filter === "all" ? true : filter === "open" ? r.status === "IN_REVIEW" : r.status !== "IN_REVIEW"));

  return (
    <main className="page">
      <div className="page-head">
        <h1>{reviewer ? "Requests" : "My Requests"}</h1>
        <Link href="/requests/new" className="btn primary">
          <Icon name="plus" />
          New Request
        </Link>
      </div>

      {reviewer && m && <SummaryLedger metrics={m} open={open} />}

      <section className="card">
        <div className="card-head">
          <div className="filters" role="group" aria-label="Filter requests">
            {FILTERS.map(([f, label]) => (
              <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {label}
              </button>
            ))}
          </div>
          <span className="muted small tnum">{shown.length} Shown</span>
        </div>
        {rows === null ? (
          <Skeleton />
        ) : shown.length === 0 ? (
          <Empty icon="list" title={filter === "closed" ? "Nothing Closed Yet" : "No Open Requests"}>
            <Link href="/requests/new" className="btn primary">
              <Icon name="plus" />
              New Request
            </Link>
          </Empty>
        ) : (
          <div className="table-wrap">
            <table className="cards">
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
                  <RequestRow key={r.id} row={r} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}

function SummaryLedger({ metrics, open }: { metrics: Metrics; open: ListRow[] }) {
  const all = metrics.comparison.find((c) => c.tier === "ALL");
  return (
    <section className="card ledger" aria-label="Summary">
      <div>
        <h3>In Review</h3>
        <div className="figure">{open.length}</div>
        <div className="aside">{open.filter((r) => r.tasks.some((t) => t.status === "WAITING_VENDOR")).length} waiting on vendor</div>
      </div>
      <div>
        <h3>Median To Approve</h3>
        <div className="figure">
          {all?.live.medianDays != null ? days(all.live.medianDays) : "–"}
          {all?.elapsedReduction != null && all.elapsedReduction > 0 && <small style={{ color: "var(--ok)" }}>−{pct(all.elapsedReduction)}</small>}
        </div>
        <div className="aside">
          Baseline {all?.baseline.medianDays != null ? days(all.baseline.medianDays) : "–"} · {all?.live.n ?? 0} closed
        </div>
      </div>
      <div>
        <h3>Fast Lane</h3>
        <div className="figure">{pct(metrics.fastLaneShare)}</div>
        <div className="aside">Target {pct(FAST_LANE_TARGET)}+</div>
      </div>
      <div>
        <h3>Overdue</h3>
        <div className={`figure ${metrics.overdueTasks ? "risk" : ""}`}>{metrics.overdueTasks}</div>
        <div className="aside">Past SLA</div>
      </div>
    </section>
  );
}

function RequestRow({ row: r }: { row: ListRow }) {
  return (
    <tr className="rowlink">
      <td data-label="Vendor">
        <div className="vendor-cell">
          <Monogram name={r.vendor} />
          <div>
            <Link href={`/requests/${r.id}`} className="cover name">
              {r.vendor}
            </Link>
            <div className="muted small">
              <span className="mono">{r.reference}</span> · {r.service}
            </div>
          </div>
        </div>
      </td>
      <td data-label="Tier">
        <TierMark tier={r.tier} />
      </td>
      <td data-label="Reviews">
        <Lanes tasks={r.tasks} />
      </td>
      <td data-label="Escalations" className="num">{r.openEscalations ? <span className="badge b-risk plain">{r.openEscalations}</span> : <span className="muted">0</span>}</td>
      <td data-label="Age" className="num">
        <div>{days(r.elapsedDays)}</div>
        {r.vendorWaitDays > VENDOR_WAIT_SHOWN_DAYS && <div className="muted small">{days(r.vendorWaitDays)} vendor</div>}
      </td>
      <td data-label="Status">
        <StatusBadge status={r.status} />
      </td>
    </tr>
  );
}
