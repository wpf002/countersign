"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, date } from "@/lib/api";
import type { Me, VendorRow, VendorStanding } from "@/lib/types";
import { Icon } from "@/components/icons";
import { Empty, Monogram, Skeleton, TierMark, useToast, useUrlParam } from "@/components/primitives";
import { RiskLabel } from "@/components/request/rail";
import { useRequireLogin } from "@/components/session";

const STANDING: Record<VendorStanding, [string, string]> = {
  CURRENT: ["b-ok", "Current"],
  DUE_SOON: ["b-wait", "Reassess Soon"],
  OVERDUE: ["b-risk", "Reassess Overdue"],
  IN_REVIEW: ["b-accent", "In Review"],
  REJECTED: ["b-neutral", "Rejected"],
  WITHDRAWN: ["b-neutral", "Withdrawn"],
};

const FILTER_KEYS = ["all", "attention", "approved"] as const;
type Filter = (typeof FILTER_KEYS)[number];
const LIFECYCLE_ROLES = ["PROCUREMENT", "ADMIN"];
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
  const [filter, setFilter] = useUrlParam<Filter>("show", FILTER_KEYS, "all");
  const [loadError, setLoadError] = useState("");
  useEffect(() => {
    if (!me) return;
    api<VendorRow[]>("/vendors")
      .then(setRows)
      .catch((e: Error) => {
        setLoadError(e.message);
        setRows([]);
      });
  }, [me]);
  if (!me) return null;
  const shown = (rows ?? []).filter((v) => matches(v, filter));
  const attention = (rows ?? []).filter((v) => matches(v, "attention")).length;

  return (
    <main className="page">
      <div className="page-head">
        <h1>Vendors</h1>
        <a href="/api/vendors/export" className="btn" download>
          <Icon name="download" />
          Export CSV
        </a>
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
          <Empty icon="building" title={loadError || (filter === "attention" ? "Nothing Due" : "No Vendors Yet")}>
            <Link href="/requests/new" className="btn primary">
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
                  <th>Standing</th>
                  <th>Risk</th>
                  <th className="num">Reassess By</th>
                  <th className="num">Next Evidence Expiry</th>
                  <th className="num">Requests</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((v) => (
                  <VendorRowView key={v.id} vendor={v} me={me} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}

function VendorRowView({ vendor: v, me }: { vendor: VendorRow; me: Me }) {
  const [cls, label] = STANDING[v.standing];
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const canReassess = LIFECYCLE_ROLES.includes(me.role) && v.standing !== "IN_REVIEW";
  const reassess = async () => {
    setBusy(true);
    try {
      const created = await api<{ id: string }>(`/vendors/${v.id}/reassess`, { method: "POST" });
      toast(`Reassessment opened for ${v.name}`);
      router.push(`/requests/${created.id}`);
    } catch (e) {
      toast((e as Error).message, true);
      setBusy(false);
    }
  };
  return (
    <tr className="rowlink">
      <td data-label="Vendor">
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
      <td data-label="Tier">
        <TierMark tier={v.latest.tier} />
      </td>
      <td data-label="Standing">
        <span className={`badge ${cls}`}>{label}</span>
      </td>
      <td data-label="Risk">
        <RiskLabel risk={v.residualRisk} />
      </td>
      <td data-label="Reassess By" className="num">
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
      <td data-label="Next Evidence Expiry" className="num">{v.nextEvidenceExpiry ? date(v.nextEvidenceExpiry) : <span className="muted">–</span>}</td>
      <td data-label="Requests" className="num">{v.requestCount}</td>
      <td className="num">
        {canReassess && (
          <button className="btn sm" onClick={reassess} disabled={busy} aria-busy={busy} aria-label={`Reassess ${v.name}`}>
            Reassess
          </button>
        )}
      </td>
    </tr>
  );
}
