"use client";

import Link from "next/link";
import { use, useEffect, useState } from "react";
import { api, date, days, evidence, humanize, usd } from "@/lib/api";
import type { Outcome, Tier } from "@/lib/types";
import { Icon, SealMark } from "@/components/icons";
import { Banner, OutcomeBadge, Skeleton, TierMark } from "@/components/primitives";
import { useRequireLogin } from "@/components/session";

interface Pkg {
  reference: string;
  intake: { vendorName: string; serviceDescription: string; businessJustification: string; annualSpendUsd: number; dataTypes: string[]; access: string; criticality: string; usesVendorPaper: boolean; offshoreDataProcessing: boolean };
  requester: string;
  tier: Tier;
  policyVersion: string;
  playbookVersion: string;
  reasons: { rule: string; text: string }[];
  sampledForSecondReview: boolean;
  reviews: { type: string; reviewer: string | null; decision: string | null; note: string | null; minutes: number | null }[];
  findings: { key: string; title: string; outcome: Outcome; severity: string; status: string; category: string; rationale: string; resolutionNote: string | null; quote: string | null; source: string }[];
  exceptions: { title: string; rationale: string; compensatingControls: string; approvedBy: string; expiresAt: string }[];
  evidence: { type: string; name: string; version: number; sha256: string; expiresAt: string | null }[];
  decision: { status: string; by: string | null; at: string | null };
  residualRisk: string;
  reassessBy: string | null;
  cycle: { elapsedDays: number; activeDays: number; queueDays: number; vendorWaitDays: number; approvalQueueDays: number };
  generatedAt: string;
}

const RISK: Record<string, string> = { LOW: "b-ok", MODERATE: "b-wait", HIGH: "b-risk" };
const SHA_SHOWN = 16;

export default function PackagePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const me = useRequireLogin();
  const [p, setP] = useState<Pkg | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (me) api<Pkg>(`/requests/${id}/package`).then(setP).catch((e: Error) => setErr(e.message));
  }, [me, id]);
  if (err)
    return (
      <main className="page">
        <Banner tone="bad">{err}</Banner>
      </main>
    );
  if (!p)
    return (
      <main className="page narrow">
        <div className="card">
          <Skeleton rows={8} />
        </div>
      </main>
    );
  const flagged = p.findings.filter((f) => f.outcome !== "ACCEPTABLE");

  return (
    <main className="page narrow">
      <div className="spread noprint" style={{ marginBottom: 20 }}>
        <Link href={`/requests/${id}`} className="btn quiet">
          <Icon name="back" />
          Request
        </Link>
        <div className="btn-group">
          <a className="btn" href={`/api/requests/${id}/package?format=md`}>
            <Icon name="download" />
            Markdown
          </a>
          <button className="btn primary" onClick={() => window.print()}>
            <Icon name="print" />
            Print Or PDF
          </button>
        </div>
      </div>
      <article className="doc-sheet">
        <header className="stack">
          <div className="spread">
            <span className="mono muted">{p.reference} · Approval Package</span>
            <SealMark />
          </div>
          <h1 style={{ fontSize: 44 }}>{p.intake.vendorName}</h1>
          <div className="row" style={{ gap: 12 }}>
            <TierMark tier={p.tier} />
            <span className={`badge ${RISK[p.residualRisk] ?? "b-neutral"}`}>{humanize(p.residualRisk)} Residual Risk</span>
          </div>
          <div className="signature">
            <Icon name={p.decision.status === "APPROVED" ? "check" : "clock"} size={20} />
            <div>
              <div className="strong">
                {humanize(p.decision.status)}
                {p.decision.by && ` by ${p.decision.by}`}
                {p.decision.at && ` on ${date(p.decision.at)}`}
              </div>
              {p.reassessBy && <div className="muted small">Reassess by {date(p.reassessBy)}</div>}
            </div>
          </div>
        </header>

        <section>
          <h2>Purpose</h2>
          <p style={{ maxWidth: "70ch" }}>{p.intake.businessJustification}</p>
          <p className="muted small">
            {p.intake.serviceDescription} · {usd(p.intake.annualSpendUsd)}/yr · {p.requester}
          </p>
        </section>

        <section>
          <h2>Data And Access</h2>
          <dl className="facts" style={{ margin: 0 }}>
            <Fact k="Data" v={p.intake.dataTypes.map(humanize).join(", ")} />
            <Fact k="Access" v={humanize(p.intake.access)} />
            <Fact k="Criticality" v={humanize(p.intake.criticality)} />
            <Fact k="Contract" v={p.intake.usesVendorPaper ? "Vendor Paper" : "Our Paper"} />
          </dl>
          <ul className="small" style={{ margin: 0, paddingLeft: 18, color: "var(--text-2)" }}>
            {p.reasons.map((r) => (
              <li key={r.rule + r.text}>{r.text}</li>
            ))}
            {p.sampledForSecondReview && <li>Picked for random secondary review</li>}
          </ul>
        </section>

        <section>
          <h2>Reviews</h2>
          <table>
            <thead>
              <tr>
                <th>Review</th>
                <th>Reviewer</th>
                <th>Decision</th>
                <th className="num">Minutes</th>
              </tr>
            </thead>
            <tbody>
              {p.reviews.map((r) => (
                <tr key={r.type}>
                  <td>
                    <div className="strong">{humanize(r.type)}</div>
                    {r.note && <div className="muted small">{r.note}</div>}
                  </td>
                  <td>{r.reviewer ?? "–"}</td>
                  <td>{r.decision ? humanize(r.decision) : "–"}</td>
                  <td className="num">{r.minutes ?? "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section>
          <h2>
            Findings <span className="muted small tnum">{flagged.length} Flagged Of {p.findings.length}</span>
          </h2>
          {flagged.length === 0 ? (
            <p className="muted">Nothing flagged.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Finding</th>
                  <th>Outcome</th>
                  <th>Resolution</th>
                </tr>
              </thead>
              <tbody>
                {flagged.map((f) => (
                  <tr key={f.key}>
                    <td>
                      <div className="strong">{f.title}</div>
                      <div className="muted small">
                        {humanize(f.category)} · {humanize(f.severity)}
                        {f.source === "AI" ? " · AI" : ""}
                      </div>
                    </td>
                    <td>
                      <OutcomeBadge outcome={f.outcome} />
                    </td>
                    <td className="small">
                      <div className="strong">{humanize(f.status)}</div>
                      <span className={f.resolutionNote ? "" : "muted"}>{f.resolutionNote ?? f.rationale}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        {p.exceptions.length > 0 && (
          <section>
            <h2>Exceptions</h2>
            {p.exceptions.map((e) => (
              <div key={e.title + e.expiresAt} className="stack-sm small">
                <div className="spread">
                  <span className="strong">{e.title}</span>
                  <span className="muted">
                    Until {date(e.expiresAt)} · {e.approvedBy}
                  </span>
                </div>
                <p>{e.rationale}</p>
                <p className="muted">Controls: {e.compensatingControls}</p>
              </div>
            ))}
          </section>
        )}

        <section>
          <h2>Evidence</h2>
          <table>
            <thead>
              <tr>
                <th>Type</th>
                <th>File</th>
                <th>SHA-256</th>
                <th className="num">Expires</th>
              </tr>
            </thead>
            <tbody>
              {p.evidence.map((e) => (
                <tr key={e.sha256 + e.type}>
                  <td>{evidence(e.type)}</td>
                  <td className="small">
                    {e.name} <span className="muted">v{e.version}</span>
                  </td>
                  <td className="mono small">{e.sha256.slice(0, SHA_SHOWN)}…</td>
                  <td className="num small">{e.expiresAt ? date(e.expiresAt) : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section>
          <h2>Cycle Time</h2>
          <dl className="facts" style={{ margin: 0 }}>
            <Fact k="Elapsed" v={days(p.cycle.elapsedDays)} />
            <Fact k="Active Review" v={days(p.cycle.activeDays)} />
            <Fact k="Vendor Wait" v={days(p.cycle.vendorWaitDays)} />
            <Fact k="Queue And Sign-Off" v={days(p.cycle.queueDays + p.cycle.approvalQueueDays)} />
          </dl>
        </section>

        <footer className="muted small">
          Generated {date(p.generatedAt)} · Policy {p.policyVersion} · Playbook {p.playbookVersion} · Machine findings are recommendations. Named reviewers made every decision.
        </footer>
      </article>
    </main>
  );
}

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt>{k}</dt>
      <dd>{v}</dd>
    </div>
  );
}
