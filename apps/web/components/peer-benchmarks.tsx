"use client";

import { useEffect, useState } from "react";
import { api, days, humanize, pct } from "../lib/api";
import { Skeleton } from "./primitives";

interface Comparison { yours: number | null; peers: number | null; peerTenants: number }
interface Benchmarks {
  sharing: boolean;
  cycleDaysByTier: Record<string, Comparison>;
  clauseAcceptance: ({ key: string; title: string } & Comparison)[];
}

const MIN_PEER_TENANTS = 3;
const HIDDEN_REASON = `Shown once ${MIN_PEER_TENANTS} other organizations contribute`;

function Row({ label, c, format }: { label: string; c: Comparison; format: (v: number) => string }) {
  return (
    <tr>
      <td>{label}</td>
      <td className="num">{c.yours != null ? format(c.yours) : "–"}</td>
      <td className="num" title={c.peers == null ? HIDDEN_REASON : `${c.peerTenants} organizations`}>
        {c.peers != null ? format(c.peers) : <span className="muted">–</span>}
      </td>
    </tr>
  );
}

export function PeerBenchmarks() {
  const [b, setB] = useState<Benchmarks | null>(null);
  useEffect(() => {
    api<Benchmarks>("/benchmarks").then(setB);
  }, []);
  if (!b)
    return (
      <section className="card">
        <Skeleton rows={4} />
      </section>
    );
  return (
    <section className="card">
      <div className="card-head">
        <h2>Peers</h2>
        {!b.sharing && <span className="badge b-ghost">Sharing Off</span>}
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">Measure</th>
              <th scope="col" className="num">Yours</th>
              <th scope="col" className="num">Peers</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(b.cycleDaysByTier).map(([tier, c]) => (
              <Row key={tier} label={`${humanize(tier)} Median`} c={c} format={days} />
            ))}
            {b.clauseAcceptance.map((c) => (
              <Row key={c.key} label={`${c.title} Signed As Written`} c={c} format={pct} />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
