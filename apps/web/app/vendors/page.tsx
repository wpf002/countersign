"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, date } from "@/lib/api";
import type { VendorRow, VendorStanding } from "@/lib/types";
import { Empty, Monogram, Skeleton, TierMark } from "@/components/primitives";
import { useRequireLogin } from "@/components/session";

const STANDING: Record<VendorStanding, [string, string]> = {
  CURRENT: ["b-ok", "Current"],
  DUE_SOON: ["b-wait", "Reassess Soon"],
  OVERDUE: ["b-risk", "Reassess Overdue"],
  IN_REVIEW: ["b-accent", "In Review"],
  REJECTED: ["b-neutral", "Rejected"],
  WITHDRAWN: ["b-neutral", "Withdrawn"],
};

type Filter = "all" | "attention" | "approved";
const FILTERS: [Filter, string][] = [
  ["all", "All"],
  ["attention", "Needs Reassessment"],
  ["approved", "Approved"],
];
const matches = (v: VendorRow, f: Filter) =>
  f === "all" ? true : f === "attention" ? v.standing === "DUE_SOON" || v.standing === "OVERDUE" : ["CURRENT", "DUE_SOON", "OVERDUE"].includes(v.standing);

export default function Vendors() {
  const me = useRequireLogin();
  const [rows, setRows] = useState<VendorRow[] | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  useEffect(() => {
    if (me) api<VendorRow[]>("/vendors").then(setRows).catch(() => setRows([]));
  }, [me]);
  if (!me) return null;
  const shown = (rows ?? []).filter((v) => matches(v, filter));
  const attention = (rows ?? []).filter((v) => matches(v, "attention")).length;

  return (
    <main className="page">
      <div className="page-head">
        <h1>Vendors</h1>
      </div>
      <section className="card">
        <div className="card-head">
          <div className="filters" role="group" aria-label="Filter vendors">
            {FILTERS.map(([f, label]) => (
              <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {label}
                {f === "attention" && attention > 0 && <span className="muted tnum"> {attention}</span>}
              </button>
            ))}
          </div>
          <span className="muted small tnum">{shown.length} Shown</span>
        </div>
        {rows === null ? (
          <Skeleton />
        ) : shown.length === 0 ? (
          <Empty icon="building" title={filter === "attention" ? "Nothing Due" : "No Vendors Yet"}>
            <Link href="/requests/new" className="btn primary">
              New Request
            </Link>
          </Empty>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Vendor</th>
                  <th>Tier</th>
                  <th>Standing</th>
                  <th className="num">Reassess By</th>
                  <th className="num">Next Evidence Expiry</th>
                  <th className="num">Requests</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((v) => {
                  const [cls, label] = STANDING[v.standing];
                  return (
                    <tr key={v.id} className="rowlink">
                      <td>
                        <div className="vendor-cell">
                          <Monogram name={v.name} />
                          <div>
                            <Link href={`/requests/${v.latest.id}`} className="cover name">
                              {v.name}
                            </Link>
                            <div className="muted small">
                              <span className="mono">{v.latest.reference}</span>
                              {v.domain && ` · ${v.domain}`}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <TierMark tier={v.latest.tier} />
                      </td>
                      <td>
                        <span className={`badge ${cls}`}>{label}</span>
                      </td>
                      <td className="num">
                        {v.reassessBy ? (
                          <>
                            <div>{date(v.reassessBy)}</div>
                            {v.daysUntilReassess != null && (
                              <div className="muted small">{v.daysUntilReassess < 0 ? `${-v.daysUntilReassess}d late` : `${v.daysUntilReassess}d left`}</div>
                            )}
                          </>
                        ) : (
                          <span className="muted">–</span>
                        )}
                      </td>
                      <td className="num">{v.nextEvidenceExpiry ? date(v.nextEvidenceExpiry) : <span className="muted">–</span>}</td>
                      <td className="num">{v.requestCount}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
