"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, humanize, when } from "@/lib/api";
import type { Tier } from "@/lib/types";
import { TierBadge, useRequireLogin } from "../ui";

interface Item {
  id: string;
  type: string;
  status: string;
  depth: string;
  slaDueAt: string;
  overdue: boolean;
  requestId: string;
  reference: string;
  vendor: string;
  tier: Tier;
  openFindings: number;
  sampled: boolean;
}

export default function Queue() {
  const me = useRequireLogin();
  const router = useRouter();
  const [items, setItems] = useState<Item[] | null>(null);
  useEffect(() => {
    if (me) api<Item[]>("/queue").then(setItems).catch(() => setItems([]));
  }, [me]);
  if (!me) return null;
  const mineNow = (items ?? []).filter((i) => i.status !== "WAITING_VENDOR");
  const parked = (items ?? []).filter((i) => i.status === "WAITING_VENDOR");

  const Table = ({ rows }: { rows: Item[] }) => (
    <table>
      <thead>
        <tr>
          <th>Vendor</th>
          <th>Review</th>
          <th>Tier</th>
          <th className="num">Open Findings</th>
          <th>Due</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((i) => (
          <tr key={i.id} className="link" onClick={() => router.push(`/requests/${i.requestId}`)}>
            <td>
              <div style={{ fontWeight: 600 }}>{i.vendor}</div>
              <div className="muted small mono">{i.reference}</div>
            </td>
            <td>
              {humanize(i.type)} {i.depth === "LIGHT" && <span className="muted small">(light)</span>}
              {i.status === "ACTIVE" && <span className="badge b-neutral" style={{ marginLeft: 6 }}>In Progress</span>}
              {i.sampled && <span className="badge b-warn" style={{ marginLeft: 6 }}>Sampled</span>}
            </td>
            <td>
              <TierBadge tier={i.tier} />
            </td>
            <td className="num">{i.openFindings || <span className="muted">0</span>}</td>
            <td>{i.overdue ? <span className="badge b-bad">Overdue · {when(i.slaDueAt)}</span> : <span className="small">{when(i.slaDueAt)}</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>My Queue</h1>
          <p className="sub">{me.role === "ADMIN" ? "Every open review." : `Open ${humanize(me.role).toLowerCase()} reviews, oldest deadline first.`}</p>
        </div>
      </div>
      <div className="stack">
        <section className="card">
          <div className="card-head">
            <h2>Needs You</h2>
            <span className="muted small">{mineNow.length}</span>
          </div>
          {items === null ? <div className="empty">Loading…</div> : mineNow.length ? <Table rows={mineNow} /> : <div className="empty">Inbox zero.</div>}
        </section>
        {parked.length > 0 && (
          <section className="card">
            <div className="card-head">
              <h2>Waiting On Vendor</h2>
              <span className="muted small">Clock is on vendor time</span>
            </div>
            <Table rows={parked} />
          </section>
        )}
      </div>
    </main>
  );
}
