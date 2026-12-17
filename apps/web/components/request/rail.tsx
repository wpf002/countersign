"use client";

import { useState } from "react";
import { api, date, days, evidence, humanize, relative, when } from "@/lib/api";
import type { RequestDetail } from "@/lib/types";
import { Icon } from "../icons";
import { Dropzone, FileRow, useToast } from "../primitives";
import { isReviewer } from "../session";
import { DAY_MS, effectiveOutcome, type PanelProps } from "./shared";

const RING_RADIUS = 18;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

const RISK_TONE: Record<RequestDetail["residualRisk"], string> = { LOW: "ok", MODERATE: "wait", HIGH: "risk" };

export function RiskLabel({ risk }: { risk: RequestDetail["residualRisk"] }) {
  return <span className={`risk-label ${RISK_TONE[risk]}`}>{humanize(risk)}</span>;
}

export function Gate({ r }: { r: RequestDetail }) {
  const done = r.tasks.filter((t) => t.status === "DONE" && t.decision !== "REJECTED").length;
  const escalations = r.findings.filter((f) => f.status === "OPEN" && effectiveOutcome(f) === "ESCALATE").length;
  const steps = r.tasks.length + 1;
  const cleared = done + (escalations === 0 ? 1 : 0);
  const headline = r.gate.ready ? "Ready To Approve" : r.gate.rejected ? "Review Rejected" : `${r.gate.blockers.length} Blocker${r.gate.blockers.length === 1 ? "" : "s"}`;
  return (
    <section className="card gate" aria-labelledby="gate-title">
      <div className="gate-head">
        <svg className="gate-ring" viewBox="0 0 44 44" role="img" aria-label={`${cleared} of ${steps} cleared`}>
          <circle className="bg" cx="22" cy="22" r={RING_RADIUS} />
          <circle className="fg" cx="22" cy="22" r={RING_RADIUS} strokeDasharray={RING_LENGTH} strokeDashoffset={RING_LENGTH * (1 - cleared / steps)} transform="rotate(-90 22 22)" />
        </svg>
        <div>
          <h2 id="gate-title" style={{ fontSize: 18 }}>
            {headline}
          </h2>
          <div className="muted small tnum">
            {cleared} of {steps} cleared · <RiskLabel risk={r.residualRisk} /> Risk
          </div>
        </div>
      </div>
      <ul className="checklist">
        {r.tasks.map((t) => {
          const ok = t.status === "DONE" && t.decision !== "REJECTED";
          const bad = t.decision === "REJECTED";
          return (
            <li key={t.id}>
              <span className={ok ? "yes" : bad ? "no" : "pending"}>
                <Icon name={ok ? "check" : bad ? "x" : "clock"} size={14} />
              </span>
              <span>
                {humanize(t.type)} {ok ? "Signed" : bad ? "Rejected" : t.status === "WAITING_VENDOR" ? "· Vendor" : ""}
              </span>
            </li>
          );
        })}
        <li>
          <span className={escalations ? "no" : "yes"}>
            <Icon name={escalations ? "alert" : "check"} size={14} />
          </span>
          <span>{escalations ? `${escalations} Open Escalation${escalations === 1 ? "" : "s"}` : "No Open Escalations"}</span>
        </li>
        {r.ticketNumber && (
          <li>
            <span className="yes">
              <Icon name="ticket" size={14} />
            </span>
            <span>
              ServiceNow <span className="mono">{r.ticketNumber}</span> · {r.ticketState}
            </span>
          </li>
        )}
        {r.zipRequestNumber && (
          <li>
            <span className="yes">
              <Icon name="link" size={14} />
            </span>
            <span>
              {r.zipLink?.startsWith("https://") ? (
                <a href={r.zipLink} target="_blank" rel="noreferrer">
                  Zip Request {r.zipRequestNumber}
                </a>
              ) : (
                `Zip Request ${r.zipRequestNumber}`
              )}
            </span>
          </li>
        )}
      </ul>
    </section>
  );
}

const SEGMENTS = [
  ["ACTIVE_REVIEW", "c-active", "Active Review"],
  ["INTERNAL_QUEUE", "c-queue", "Internal Queue"],
  ["VENDOR_WAIT", "c-vendor", "Vendor Wait"],
  ["APPROVAL_QUEUE", "c-approval", "Final Sign-Off"],
] as const;

/** Buckets and total are in days. */
export function CycleBar({ buckets, total }: { buckets: Record<string, number>; total: number }) {
  const sum = total || 1;
  return (
    <>
      <div className="bar" role="img" aria-label={SEGMENTS.map(([k, , l]) => `${l} ${Math.round(((buckets[k] ?? 0) / sum) * 100)}%`).join(", ")}>
        {SEGMENTS.map(([k, c], i) => (
          <span key={k} className={c} style={{ width: `${((buckets[k] ?? 0) / sum) * 100}%`, animationDelay: `${i * 60}ms` }} />
        ))}
      </div>
      <div className="legend">
        {SEGMENTS.map(([k, c, label]) => (
          <div key={k}>
            <i className={c} />
            {label}
            <b>{days(buckets[k] ?? 0)}</b>
          </div>
        ))}
      </div>
    </>
  );
}

export function Cycle({ r }: { r: RequestDetail }) {
  return (
    <section className="card card-pad">
      <div className="spread" style={{ marginBottom: 12 }}>
        <h2 style={{ fontSize: 18 }}>Time</h2>
        <span className="mono strong">{days(r.cycle.elapsedMs / DAY_MS)}</span>
      </div>
      <CycleBar buckets={Object.fromEntries(Object.entries(r.cycle.buckets).map(([k, ms]) => [k, ms / DAY_MS]))} total={r.cycle.elapsedMs / DAY_MS} />
    </section>
  );
}

const UPLOAD_TYPES = ["MSA", "DPA", "SOC2", "BRIDGE_LETTER", "ISO27001", "PENTEST", "INSURANCE", "BCP", "OTHER"];

export function Evidence({ r, me, open, act }: Omit<PanelProps, "setModal">) {
  const docs = r.documents.filter((d) => d.current);
  const received = r.requiredEvidence.length - r.missingEvidence.length;
  return (
    <section className="card">
      <div className="card-head">
        <h2 style={{ fontSize: 18 }}>Evidence</h2>
        <span className="muted small tnum">
          {received} of {r.requiredEvidence.length}
        </span>
      </div>
      <div className="card-pad stack" style={{ gap: 12 }}>
        {r.requiredEvidence.length > 0 && <EvidenceChecklist r={r} />}
        {docs.length > 0 && (
          <div>
            {docs.map((d) => (
              <FileRow
                key={d.id}
                name={d.name}
                href={`/api/documents/${d.id}/download`}
                meta={`${evidence(d.type)} v${d.version} · ${d.fromVendor ? "Vendor" : d.uploadedBy.split(" (")[0]}${d.expiresAt ? ` · until ${date(d.expiresAt)}` : ""}`}
                aside={
                  <span className="mono muted small" title={`SHA-256 ${d.sha256}`}>
                    {d.sha256.slice(0, 7)}
                  </span>
                }
              />
            ))}
          </div>
        )}
        {open && (isReviewer(me) || me.role === "REQUESTER") && <EvidenceUpload r={r} act={act} />}
      </div>
    </section>
  );
}

function EvidenceChecklist({ r }: { r: PanelProps["r"] }) {
  return (
    <ul className="checklist" style={{ padding: 0 }}>
      {r.requiredEvidence.map((t) => {
        const have = !r.missingEvidence.includes(t);
        return (
          <li key={t}>
            <span className={have ? "yes" : "pending"}>
              <Icon name={have ? "check" : "clock"} size={14} />
            </span>
            <span>
              {t === "SOC2" ? "SOC 2 Or ISO 27001" : evidence(t)}
              {t === "QUESTIONNAIRE" && r.answers.length > 0 && <span className="muted"> · {r.answers.length} answers</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function EvidenceUpload({ r, act }: Pick<PanelProps, "r" | "act">) {
  const [type, setType] = useState(r.missingEvidence.find((t) => t !== "QUESTIONNAIRE") ?? "MSA");
  const [expires, setExpires] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  const upload = async () => {
    if (!file) return;
    setBusy(true);
    const fd = new FormData();
    fd.append("type", type);
    if (expires) fd.append("expiresAt", expires);
    fd.append("file", file);
    await act(() => api(`/requests/${r.id}/documents`, { method: "POST", body: fd }), `${evidence(type)} uploaded and analyzed`);
    setFile(null);
    setBusy(false);
  };

  return (
    <>
      <div className="divider" />
      <div className="form-grid">
        <div className="field">
          <label htmlFor="ev-type">Type</label>
          <select id="ev-type" value={type} onChange={(e) => setType(e.target.value)}>
            {UPLOAD_TYPES.map((t) => (
              <option key={t} value={t}>
                {evidence(t)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="ev-exp">Valid Until</label>
          <input id="ev-exp" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
        </div>
      </div>
      <Dropzone file={file} onFile={setFile} />
      <button className="btn primary" disabled={!file || busy} onClick={upload} aria-busy={busy}>
        {busy ? "Analyzing…" : "Upload And Analyze"}
      </button>
    </>
  );
}

const EMAIL = /.+@.+\..+/;

export function VendorContact({ r, me, open, act }: Omit<PanelProps, "setModal">) {
  const [email, setEmail] = useState("");
  const [link, setLink] = useState("");
  const toast = useToast();
  const invite = async () => {
    try {
      const res = await api<{ url: string }>(`/requests/${r.id}/invites`, { method: "POST", json: { email } });
      setLink(res.url);
      setEmail("");
      await act(async () => undefined, "Invite created");
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  const copy = async () => {
    await navigator.clipboard.writeText(link);
    toast("Link copied");
  };
  return (
    <section className="card">
      <div className="card-head">
        <h2 style={{ fontSize: 18 }}>Vendor</h2>
        {r.vendor.domain && <span className="muted small">{r.vendor.domain}</span>}
      </div>
      <div className="card-pad stack" style={{ gap: 12 }}>
        {r.invites.map((i) => (
          <div key={i.id} className="spread small">
            <span className="row" style={{ gap: 8 }}>
              <Icon name="mail" size={14} />
              {i.email}
            </span>
            <span className={i.lastUsedAt ? "" : "muted"}>{i.lastUsedAt ? `Opened ${relative(i.lastUsedAt)}` : "Not Opened"}</span>
          </div>
        ))}
        {open && isReviewer(me) && (
          <form
            className="row"
            style={{ flexWrap: "nowrap" }}
            onSubmit={(e) => {
              e.preventDefault();
              invite();
            }}
          >
            <label htmlFor="invite-email" className="sr-only">
              Vendor Contact Email
            </label>
            <input id="invite-email" type="email" placeholder="security@vendor.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            <button className="btn" disabled={!EMAIL.test(email)}>
              Invite
            </button>
          </form>
        )}
        {link && (
          <div className="banner ok">
            <Icon name="link" />
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="strong small">Portal Link · Shown Once</div>
              <a href={link} target="_blank" rel="noreferrer" className="mono" style={{ wordBreak: "break-all" }}>
                {link}
              </a>
            </div>
            <button className="btn sm" onClick={copy} aria-label="Copy portal link">
              <Icon name="copy" />
            </button>
          </div>
        )}
        {r.infoRequests.map((q) => (
          <div key={q.id} className="stack-sm small" style={{ paddingTop: 12, borderTop: "1px solid var(--border)" }}>
            <div className="spread">
              <span className="strong">{humanize(q.taskType)} Asked</span>
              <span className="muted">{when(q.createdAt)}</span>
            </div>
            <p>{q.message}</p>
            {q.response ? <p className="resolution">{q.response}</p> : <span className="badge b-wait" style={{ alignSelf: "flex-start" }}>Waiting</span>}
          </div>
        ))}
      </div>
    </section>
  );
}

export function Reasons({ r }: { r: RequestDetail }) {
  return (
    <section className="card card-pad stack-sm">
      <div className="spread">
        <h2 style={{ fontSize: 18 }}>Why {humanize(r.tier)}</h2>
        <span className="mono muted">{r.policyVersion}</span>
      </div>
      <ul className="checklist" style={{ padding: 0 }}>
        {r.reasons.map((x) => (
          <li key={x.rule + x.text}>
            <span className="pending">
              <Icon name="chevron" size={14} />
            </span>
            <span>{x.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Exceptions({ r }: { r: RequestDetail }) {
  return (
    <section className="card">
      <div className="card-head">
        <h2 style={{ fontSize: 18 }}>Exceptions</h2>
        <span className="muted small tnum">{r.exceptions.length}</span>
      </div>
      <div className="card-pad stack" style={{ gap: 12 }}>
        {r.exceptions.map((e) => (
          <div key={e.id} className="stack-sm small">
            <div className="spread">
              <span className="strong">{e.title}</span>
              <span className="muted">Until {date(e.expiresAt)}</span>
            </div>
            <p>{e.rationale}</p>
            <p className="muted">
              {e.compensatingControls} · {e.approvedBy}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}
