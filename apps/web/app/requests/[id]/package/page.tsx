"use client";

import Link from "next/link";
import { use, useEffect, useState } from "react";
import { api, evidence, days, humanize, usd } from "@/lib/api";
import type { Outcome, Tier } from "@/lib/types";
import { OutcomeBadge, TierBadge, useRequireLogin } from "../../../ui";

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
  summary: { legal: Record<Outcome, number>; security: Record<Outcome, number>; openEscalations: number };
  cycle: { elapsedDays: number; activeDays: number; queueDays: number; vendorWaitDays: number; approvalQueueDays: number };
  generatedAt: string;
}

export default function PackagePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const me = useRequireLogin();
  const [p, setP] = useState<Pkg | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (me) api<Pkg>(`/requests/${id}/package`).then(setP).catch((e) => setErr(e.message));
  }, [me, id]);
  if (err) return <main className="page"><div className="banner bad">{err}</div></main>;
  if (!p) return <main className="page"><div className="empty">Loading…</div></main>;
  const flagged = p.findings.filter((f) => f.outcome !== "ACCEPTABLE");
  const riskCls = p.residualRisk === "LOW" ? "b-ok" : p.residualRisk === "MODERATE" ? "b-warn" : "b-bad";

  return (
    <main className="page" style={{ maxWidth: 960 }}>
      <div className="row noprint" style={{ justifyContent: "space-between", marginBottom: 16 }}>
        <Link href={`/requests/${id}`} className="small">← Back To Request</Link>
        <div className="row">
          <a className="btn" href={`/api/requests/${id}/package?format=md`}>Download Markdown</a>
          <button className="btn primary" onClick={() => window.print()}>Print Or Save PDF</button>
        </div>
      </div>
      <article className="card card-pad stack" style={{ gap: 22, padding: "32px 36px" }}>
        <header className="stack" style={{ gap: 8 }}>
          <div className="muted small mono">{p.reference} · Approval Package</div>
          <div className="row" style={{ gap: 12 }}>
            <h1>{p.intake.vendorName}</h1>
            <TierBadge tier={p.tier} />
            <span className={`badge ${riskCls}`}>{humanize(p.residualRisk)} Residual Risk</span>
          </div>
          <p>
            <strong>{humanize(p.decision.status)}</strong>
            {p.decision.by && ` by ${p.decision.by}`}
            {p.decision.at && ` on ${p.decision.at.slice(0, 10)}`}
            {p.reassessBy && <> · reassess by <strong>{p.reassessBy}</strong></>}
          </p>
        </header>

        <Section title="Why We Need It">
          <p>{p.intake.businessJustification}</p>
          <p className="muted small">{p.intake.serviceDescription} · {usd(p.intake.annualSpendUsd)}/yr · requested by {p.requester}</p>
        </Section>

        <Section title="Data And Access">
          <div className="grid-kpi" style={{ marginBottom: 0 }}>
            <Fact k="Data" v={p.intake.dataTypes.map(humanize).join(", ")} />
            <Fact k="Access" v={humanize(p.intake.access)} />
            <Fact k="Criticality" v={humanize(p.intake.criticality)} />
            <Fact k="Contract" v={p.intake.usesVendorPaper ? "Vendor paper" : "Our paper"} />
          </div>
          <ul className="small" style={{ margin: "10px 0 0", paddingLeft: 18 }}>
            {p.reasons.map((r) => <li key={r.rule + r.text}><span className="mono muted">{r.rule}</span> {r.text}</li>)}
            {p.sampledForSecondReview && <li>Picked for random secondary review</li>}
          </ul>
        </Section>

        <Section title="Reviews">
          <table>
            <thead><tr><th>Review</th><th>Reviewer</th><th>Decision</th><th className="num">Minutes</th><th>Note</th></tr></thead>
            <tbody>
              {p.reviews.map((r) => (
                <tr key={r.type}><td>{humanize(r.type)}</td><td>{r.reviewer ?? "–"}</td><td>{r.decision ? humanize(r.decision) : "–"}</td><td className="num">{r.minutes ?? "–"}</td><td className="small">{r.note}</td></tr>
              ))}
            </tbody>
          </table>
        </Section>

        <Section title={`Findings · ${flagged.length} Flagged Of ${p.findings.length}`}>
          {flagged.length === 0 ? <p className="muted">Nothing flagged.</p> : (
            <table>
              <thead><tr><th>Finding</th><th>Outcome</th><th>Status</th><th>Resolution</th></tr></thead>
              <tbody>
                {flagged.map((f) => (
                  <tr key={f.key}>
                    <td><div style={{ fontWeight: 500 }}>{f.title}</div><div className="muted small">{humanize(f.category)} · {humanize(f.severity)}{f.source === "AI" ? " · AI" : ""}</div></td>
                    <td><OutcomeBadge outcome={f.outcome} /></td>
                    <td className="small">{humanize(f.status)}</td>
                    <td className="small">{f.resolutionNote ?? <span className="muted">{f.rationale}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>

        {p.exceptions.length > 0 && (
          <Section title="Exceptions And Risk Acceptance">
            {p.exceptions.map((e) => (
              <div key={e.title + e.expiresAt} className="small" style={{ marginBottom: 8 }}>
                <strong>{e.title}</strong> · until {e.expiresAt.slice(0, 10)} · {e.approvedBy}
                <div>{e.rationale}</div>
                <div className="muted">Compensating controls: {e.compensatingControls}</div>
              </div>
            ))}
          </Section>
        )}

        <Section title="Evidence">
          <table>
            <thead><tr><th>Type</th><th>File</th><th>Version</th><th>SHA-256</th><th>Expires</th></tr></thead>
            <tbody>
              {p.evidence.map((e) => (
                <tr key={e.sha256 + e.type}><td>{evidence(e.type)}</td><td className="small">{e.name}</td><td>v{e.version}</td><td className="mono small">{e.sha256.slice(0, 16)}…</td><td className="small">{e.expiresAt?.slice(0, 10) ?? "–"}</td></tr>
              ))}
            </tbody>
          </table>
        </Section>

        <Section title="Cycle Time">
          <p className="small">
            {days(p.cycle.elapsedDays)} elapsed: {days(p.cycle.activeDays)} active review, {days(p.cycle.queueDays)} internal queue, {days(p.cycle.vendorWaitDays)} vendor wait, {days(p.cycle.approvalQueueDays)} final sign-off.
          </p>
        </Section>

        <footer className="muted small">
          Generated {new Date(p.generatedAt).toLocaleString()} · policy {p.policyVersion} · playbook {p.playbookVersion}. Machine findings are recommendations; every decision above was made by a named reviewer.
        </footer>
      </article>
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="stack" style={{ gap: 10 }}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}
function Fact({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <div className="muted small">{k}</div>
      <div style={{ fontWeight: 500 }}>{v}</div>
    </div>
  );
}
