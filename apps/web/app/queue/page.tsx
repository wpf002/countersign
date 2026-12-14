"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, humanize, relative, when } from "@/lib/api";
import type { Tier } from "@/lib/types";
import { Empty, Monogram, Skeleton, TierMark } from "@/components/primitives";
import { useRequireLogin } from "@/components/session";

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
  const [items, setItems] = useState<Item[] | null>(null);
  useEffect(() => {
    if (me) api<Item[]>("/queue").then(setItems).catch(() => setItems([]));
  }, [me]);
  if (!me) return null;
  const now = (items ?? []).filter((i) => i.status !== "WAITING_VENDOR");
  const parked = (items ?? []).filter((i) => i.status === "WAITING_VENDOR");

  return (
    <main className="page">
      <div className="page-head">
        <h1>My Queue</h1>
        {me.role !== "ADMIN" && <span className="badge b-ghost plain">{humanize(me.role)} Reviews</span>}
      </div>
      <div className="stack">
        <section className="card">
          <div className="card-head">
            <h2>Needs You</h2>
            <span className="muted small tnum">{now.length}</span>
          </div>
          {items === null ? (
            <Skeleton rows={3} />
          ) : now.length ? (
            <QueueTable rows={now} />
          ) : (
            <Empty icon="inbox" title="Inbox Zero">
              <Link href="/" className="btn">
                All Requests
              </Link>
            </Empty>
          )}
        </section>
        {parked.length > 0 && (
          <section className="card">
            <div className="card-head">
              <h2>Waiting On Vendor</h2>
              <span className="muted small tnum">{parked.length}</span>
            </div>
            <QueueTable rows={parked} />
          </section>
        )}
      </div>
    </main>
  );
}

function QueueTable({ rows }: { rows: Item[] }) {
  return (
    <div className="table-wrap">
      <table className="cards">
        <thead>
          <tr>
            <th>Vendor</th>
            <th>Review</th>
            <th>Tier</th>
            <th className="num">Open Findings</th>
            <th className="num">Due</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((i) => (
            <tr key={i.id} className="rowlink">
              <td data-label="Vendor">
                <div className="vendor-cell">
                  <Monogram name={i.vendor} />
                  <div>
                    <Link href={`/requests/${i.requestId}`} className="cover name">
                      {i.vendor}
                    </Link>
                    <div className="muted small mono">{i.reference}</div>
                  </div>
                </div>
              </td>
              <td data-label="Review">
                <div className="row">
                  <span className="strong">{humanize(i.type)}</span>
                  {i.depth === "LIGHT" && <span className="badge b-ghost plain">Light</span>}
                  {i.status === "ACTIVE" && <span className="badge b-accent">In Progress</span>}
                  {i.sampled && <span className="badge b-wait plain">Sampled</span>}
                </div>
              </td>
              <td data-label="Tier">
                <TierMark tier={i.tier} />
              </td>
              <td data-label="Open Findings" className="num">{i.openFindings ? <span className="strong">{i.openFindings}</span> : <span className="muted">0</span>}</td>
              <td data-label="Due" className="num" title={when(i.slaDueAt)}>
                {i.overdue ? <span className="badge b-risk">Overdue {relative(i.slaDueAt).replace(" ago", "")}</span> : <span className="tnum">Due {relative(i.slaDueAt)}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
