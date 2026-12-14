"use client";

import Link from "next/link";
import { use, useCallback, useEffect, useMemo, useState } from "react";
import { api, evidence, days, humanize, usd, when } from "@/lib/api";
import type { Finding, Me, Outcome, RequestDetail, Task } from "@/lib/types";
import { Modal, OutcomeBadge, StatusBadge, TierBadge, isReviewer, useRequireLogin, useToast } from "../../ui";

const CAT_OWNER: Record<string, string[]> = { LEGAL: ["LEGAL"], PRIVACY: ["PRIVACY", "LEGAL"], SECURITY: ["SECURITY"] };
const canFinding = (me: Me, cat: string) => me.role === "ADMIN" || (CAT_OWNER[cat] ?? []).includes(me.role);
const canTask = (me: Me, type: string) => me.role === "ADMIN" || me.role === type;
const effective = (f: Finding): Outcome => f.reviewerOutcome ?? f.outcome;

export default function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const me = useRequireLogin();
  const toast = useToast();
  const [r, setR] = useState<RequestDetail | null>(null);
  const [err, setErr] = useState("");
  const [modal, setModal] = useState<React.ReactNode>(null);

  const load = useCallback(() => {
    api<RequestDetail>(`/requests/${id}`).then(setR).catch((e) => setErr(e.message));
  }, [id]);
  useEffect(() => {
    if (me) load();
  }, [me, load]);

  const act = useCallback(
    async (fn: () => Promise<unknown>, ok?: string) => {
      try {
        await fn();
        if (ok) toast(ok);
        setModal(null);
        load();
      } catch (e) {
        toast((e as Error).message, true);
      }
    },
    [load, toast],
  );

  if (!me) return null;
  if (err) return <main className="page"><div className="banner bad">{err}</div></main>;
  if (!r) return <main className="page"><div className="empty">Loading…</div></main>;

  const reviewer = isReviewer(me);
  const open = r.status === "IN_REVIEW";
  const canDecide = open && ["PROCUREMENT", "EXECUTIVE", "ADMIN"].includes(me.role);

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <div className="row small muted" style={{ marginBottom: 6 }}>
            <Link href="/">Requests</Link> / <span className="mono">{r.reference}</span>
          </div>
          <div className="row" style={{ gap: 12 }}>
            <h1>{r.vendor.name}</h1>
            <TierBadge tier={r.tier} />
            <StatusBadge status={r.status} />
            {r.sampled && <span className="badge b-warn" title="Randomly picked for a second look to keep Fast Lane honest">Sampled</span>}
          </div>
          <p className="sub">
            {r.intake.serviceDescription} · {usd(r.intake.annualSpendUsd)}/yr · requested by {r.requester.name}
          </p>
        </div>
        <div className="row">
          {reviewer && (
            <Link href={`/requests/${r.id}/package`} className="btn">
              Approval Package
            </Link>
          )}
          {canDecide && (
            <>
              <button className="btn" onClick={() => setModal(<RejectForm onDone={(note) => act(() => api(`/requests/${r.id}/decision`, { method: "POST", json: { decision: "REJECTED", note } }), "Rejected")} close={() => setModal(null)} />)}>
                Reject
              </button>
              <button className="btn go" disabled={!r.gate.ready} title={r.gate.ready ? "" : "Clear the blockers first"} onClick={() => act(() => api(`/requests/${r.id}/decision`, { method: "POST", json: { decision: "APPROVED" } }), "Approved. Requester notified.")}>
                Approve Vendor
              </button>
            </>
          )}
        </div>
      </div>

      {open && reviewer && (
        <div className={`banner ${r.gate.ready ? "ok" : r.gate.rejected ? "bad" : "warn"}`}>
          <div>
            <strong>{r.gate.ready ? "Ready for final approval." : `${r.gate.blockers.length} thing${r.gate.blockers.length === 1 ? "" : "s"} before this can be approved`}</strong>
            {!r.gate.ready && (
              <Blockers items={r.gate.blockers} />
            )}
          </div>
        </div>
      )}
      {!open && (
        <div className={`banner ${r.status === "APPROVED" ? "ok" : "bad"}`}>
          <div>
            <strong>{humanize(r.status)}</strong> {r.closedAt && `on ${when(r.closedAt)}`} after {days(r.cycle.elapsedMs / 86_400_000)}.
            {r.decisionNote && <p className="small">{r.decisionNote}</p>}
          </div>
        </div>
      )}

      <div className="grid-2">
        <div className="stack">
          <Reviews r={r} me={me} open={open} act={act} setModal={setModal} />
          {reviewer && <Findings r={r} me={me} open={open} act={act} setModal={setModal} />}
          {!reviewer && <RequesterView r={r} />}
        </div>
        <div className="stack">
          <Cycle r={r} />
          <Evidence r={r} me={me} open={open} act={act} />
          {reviewer && <Vendor r={r} me={me} open={open} act={act} />}
          <Reasons r={r} />
          {reviewer && r.exceptions.length > 0 && <Exceptions r={r} />}
          {reviewer && <Activity r={r} />}
        </div>
      </div>
      {modal}
    </main>
  );
}

function Blockers({ items }: { items: string[] }) {
  const [all, setAll] = useState(false);
  const reviews = items.filter((b) => !b.startsWith("Open escalation"));
  const esc = items.filter((b) => b.startsWith("Open escalation")).map((b) => b.replace("Open escalation: ", ""));
  return (
    <div className="small" style={{ marginTop: 4 }}>
      {reviews.length > 0 && <p>{reviews.join(" · ")}</p>}
      {esc.length > 0 && (
        <p style={{ marginTop: 4 }}>
          {esc.length} open escalation{esc.length === 1 ? "" : "s"}: {(all ? esc : esc.slice(0, 5)).join(", ")}
          {esc.length > 5 && (
            <button className="btn quiet sm" onClick={() => setAll(!all)}>
              {all ? "Show Less" : `+${esc.length - 5} More`}
            </button>
          )}
        </p>
      )}
    </div>
  );
}

type Act = (fn: () => Promise<unknown>, ok?: string) => Promise<void>;
type Props = { r: RequestDetail; me: Me; open: boolean; act: Act; setModal: (n: React.ReactNode) => void };

/* ---------------------------------------------------------------- reviews */

function Reviews({ r, me, open, act, setModal }: Props) {
  return (
    <section className="card">
      <div className="card-head">
        <h2>Reviews</h2>
        <span className="muted small">Running in parallel</span>
      </div>
      {r.tasks.map((t) => {
        const late = t.status !== "DONE" && new Date(t.slaDueAt) < new Date();
        const mine = open && canTask(me, t.type);
        return (
          <div key={t.id} className="task">
            <div>
              <div className="row" style={{ gap: 8 }}>
                <strong>{humanize(t.type)}</strong>
                {t.depth === "LIGHT" && <span className="badge b-ghost">Light</span>}
                <TaskState t={t} late={late} />
              </div>
              <div className="muted small" style={{ marginTop: 3 }}>
                {t.status === "DONE"
                  ? `${t.reviewer?.name ?? "Closed"}${t.completedAt ? ` · ${when(t.completedAt)}` : ""}${t.minutes != null ? ` · ${t.minutes} min` : ""}`
                  : `Due ${when(t.slaDueAt)}${t.reviewer ? ` · ${t.reviewer.name}` : ""}`}
              </div>
              {t.note && <p className="small" style={{ marginTop: 4 }}>{t.note}</p>}
            </div>
            {mine && (
              <div className="row">
                {t.status === "QUEUED" && <button className="btn sm" onClick={() => act(() => api(`/tasks/${t.id}/start`, { method: "POST" }))}>Start</button>}
                {(t.status === "ACTIVE" || t.status === "QUEUED") && t.type !== "PROCUREMENT" && t.type !== "FINANCE" && t.type !== "EXECUTIVE" && (
                  <button className="btn sm" onClick={() => setModal(<AskVendor type={t.type} close={() => setModal(null)} onDone={(m) => act(() => api(`/requests/${r.id}/ask-vendor`, { method: "POST", json: { taskType: t.type, message: m } }), "Sent to vendor")} />)}>
                    Ask Vendor
                  </button>
                )}
                {t.status !== "DONE" && (
                  <button className="btn sm primary" onClick={() => setModal(<CompleteTask t={t} close={() => setModal(null)} onDone={(b) => act(() => api(`/tasks/${t.id}/complete`, { method: "POST", json: b }), `${humanize(t.type)} review done`)} />)}>
                    Complete
                  </button>
                )}
                {t.status === "DONE" && <button className="btn sm quiet" onClick={() => act(() => api(`/tasks/${t.id}/reopen`, { method: "POST" }))}>Reopen</button>}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}

function TaskState({ t, late }: { t: Task; late: boolean }) {
  if (t.status === "DONE") {
    const cls = t.decision === "REJECTED" ? "b-bad" : t.decision === "APPROVED_WITH_CONDITIONS" ? "b-warn" : "b-ok";
    return <span className={`badge ${cls}`}>{t.decision ? humanize(t.decision) : "Closed"}</span>;
  }
  if (t.status === "WAITING_VENDOR") return <span className="badge b-warn">Waiting On Vendor</span>;
  if (late) return <span className="badge b-bad">Overdue</span>;
  return <span className="badge b-neutral">{t.status === "ACTIVE" ? "In Progress" : "Queued"}</span>;
}

function CompleteTask({ t, close, onDone }: { t: Task; close: () => void; onDone: (b: { decision: string; note?: string; minutes?: number }) => void }) {
  const [decision, setDecision] = useState("APPROVED");
  const [note, setNote] = useState("");
  const [minutes, setMinutes] = useState("");
  return (
    <Modal title={`Complete ${humanize(t.type)} Review`} onClose={close}>
      <div className="choices">
        {["APPROVED", "APPROVED_WITH_CONDITIONS", "REJECTED"].map((d) => (
          <label key={d} className={`choice ${decision === d ? "on" : ""}`}>
            <input type="radio" checked={decision === d} onChange={() => setDecision(d)} />
            {humanize(d)}
          </label>
        ))}
      </div>
      <label className="field">
        Note {decision === "APPROVED" && <span className="hint">Optional</span>}
        <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={decision === "REJECTED" ? "Why it can't go ahead" : "Conditions, follow-ups"} />
      </label>
      <label className="field">
        Minutes Spent <span className="hint">Feeds the reviewer-effort metric</span>
        <input type="number" min={0} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
      </label>
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <button className="btn" onClick={close}>Cancel</button>
        <button className="btn primary" onClick={() => onDone({ decision, note: note || undefined, minutes: minutes ? Number(minutes) : undefined })}>
          Save Decision
        </button>
      </div>
    </Modal>
  );
}

function AskVendor({ type, close, onDone }: { type: string; close: () => void; onDone: (m: string) => void }) {
  const [m, setM] = useState("");
  return (
    <Modal title="Ask The Vendor" onClose={close}>
      <p className="muted small">Your {humanize(type).toLowerCase()} review pauses and the clock moves to vendor wait until they answer or upload.</p>
      <textarea value={m} onChange={(e) => setM(e.target.value)} placeholder="What do you need from them?" autoFocus />
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <button className="btn" onClick={close}>Cancel</button>
        <button className="btn primary" disabled={m.trim().length < 5} onClick={() => onDone(m)}>Send</button>
      </div>
    </Modal>
  );
}

function RejectForm({ close, onDone }: { close: () => void; onDone: (note: string) => void }) {
  const [n, setN] = useState("");
  return (
    <Modal title="Reject Request" onClose={close}>
      <textarea value={n} onChange={(e) => setN(e.target.value)} placeholder="The requester sees this" autoFocus />
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <button className="btn" onClick={close}>Cancel</button>
        <button className="btn primary" disabled={!n.trim()} onClick={() => onDone(n)}>Reject</button>
      </div>
    </Modal>
  );
}

/* ---------------------------------------------------------------- findings */

function Findings({ r, me, open, act, setModal }: Props) {
  const cats = ["LEGAL", "PRIVACY", "SECURITY"] as const;
  const counts = Object.fromEntries(cats.map((c) => [c, r.findings.filter((f) => f.category === c && effective(f) !== "ACCEPTABLE").length]));
  const [tab, setTab] = useState<(typeof cats)[number]>(() => cats.find((c) => counts[c]! > 0) ?? "LEGAL");
  const [showAll, setShowAll] = useState(false);
  const list = useMemo(() => {
    const order = { ESCALATE: 0, FALLBACK: 1, ACCEPTABLE: 2 };
    return r.findings
      .filter((f) => f.category === tab && (showAll || effective(f) !== "ACCEPTABLE"))
      .sort((a, b) => (a.status === "OPEN" ? 0 : 1) - (b.status === "OPEN" ? 0 : 1) || order[effective(a)] - order[effective(b)]);
  }, [r.findings, tab, showAll]);
  const msaDoc = r.documents.find((d) => d.type === "MSA" && d.current);

  return (
    <section className="card">
      <div className="card-head">
        <div className="row">
          <h2>Findings</h2>
          <div className="tabs">
            {cats.map((c) => (
              <button key={c} className={`tab ${tab === c ? "on" : ""}`} onClick={() => setTab(c)}>
                {humanize(c)} {counts[c] ? <span className="muted">· {counts[c]}</span> : null}
              </button>
            ))}
          </div>
        </div>
        <div className="row">
          <label className="toggle small">
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Show Acceptable
          </label>
          {open && canFinding(me, tab) && (
            <button className="btn sm" onClick={() => setModal(<AddFinding cat={tab} close={() => setModal(null)} onDone={(b) => act(() => api(`/requests/${r.id}/findings`, { method: "POST", json: b }), "Added. Counts as a machine miss in the eval.")} />)}>
              Add Finding
            </button>
          )}
        </div>
      </div>
      {tab !== "SECURITY" && !msaDoc && <div className="empty">No contract uploaded yet. Upload the MSA under Evidence to run the playbook.</div>}
      {list.length === 0 && (tab === "SECURITY" || msaDoc) && <div className="empty">Nothing flagged here.</div>}
      {list.map((f) => (
        <FindingRow key={f.id} f={f} r={r} me={me} open={open} act={act} setModal={setModal} />
      ))}
    </section>
  );
}

function FindingRow({ f, r, me, open, act, setModal }: Props & { f: Finding }) {
  const eff = effective(f);
  const can = open && canFinding(me, f.category);
  const done = f.status !== "OPEN";
  const post = (body: object, ok: string) => act(() => api(`/findings/${f.id}`, { method: "POST", json: body }), ok);
  return (
    <div className={`finding ${done ? "resolved" : ""}`}>
      <div className="spread">
        <div className="row" style={{ gap: 8 }}>
          <span className="title">{f.title}</span>
          <OutcomeBadge outcome={eff} />
          {f.reviewerOutcome && <span className="badge b-ghost" title="Reviewer changed the machine outcome">Was {humanize(f.outcome)}</span>}
          {f.source === "AI" && <span className="badge b-neutral" title="Second opinion from the model; it disagreed with the rule engine">AI · {Math.round(f.confidence * 100)}%</span>}
          {f.source === "HUMAN" && <span className="badge b-ghost">Added By Reviewer</span>}
          {f.severity !== "INFO" && <span className="muted small">{humanize(f.severity)}</span>}
        </div>
        {done && <span className="badge b-ghost">{humanize(f.status)}</span>}
      </div>
      <p className="small">{f.rationale}</p>
      {f.citation && <blockquote className={`cite ${eff === "ESCALATE" ? "bad" : eff === "FALLBACK" ? "warn" : ""}`}>{f.citation.quote}</blockquote>}
      {f.suggestion && !done && (
        <div className="suggest">
          <b>Playbook language:</b> {f.suggestion}
        </div>
      )}
      {f.resolutionNote && (
        <p className="small muted">
          {f.resolvedBy}: {f.resolutionNote}
        </p>
      )}
      {can && (
        <div className="row">
          {!done && (
            <>
              <button className="btn sm" onClick={() => (eff === "ESCALATE" ? setModal(<NoteModal title="Accept As-Is" label="Why is this OK for this deal?" close={() => setModal(null)} onDone={(note) => post({ action: "ACCEPT", note }, "Accepted")} />) : post({ action: "ACCEPT" }, "Accepted"))}>
                Accept
              </button>
              <button className="btn sm" onClick={() => setModal(<NoteModal title="Mark Resolved" label="How was it fixed? (e.g. vendor agreed to 12-month cap)" close={() => setModal(null)} onDone={(note) => post({ action: "RESOLVE", note }, "Resolved")} />)}>
                Resolved
              </button>
              <button className="btn sm" onClick={() => setModal(<Reclassify f={f} close={() => setModal(null)} onDone={(b) => post({ action: "RECLASSIFY", ...b }, "Reclassified. Logged for the eval.")} />)}>
                Disagree
              </button>
              {eff === "ESCALATE" && (
                <button className="btn sm" onClick={() => setModal(<ExceptionForm f={f} close={() => setModal(null)} onDone={(b) => act(() => api(`/requests/${r.id}/exceptions`, { method: "POST", json: { ...b, findingId: f.id } }), "Exception granted")} />)}>
                  Grant Exception
                </button>
              )}
            </>
          )}
          {done && f.resolvedBy !== "system" && <button className="btn sm quiet" onClick={() => post({ action: "REOPEN" }, "Reopened")}>Reopen</button>}
        </div>
      )}
    </div>
  );
}

function NoteModal({ title, label, close, onDone }: { title: string; label: string; close: () => void; onDone: (n: string) => void }) {
  const [n, setN] = useState("");
  return (
    <Modal title={title} onClose={close}>
      <label className="field">
        {label}
        <textarea value={n} onChange={(e) => setN(e.target.value)} autoFocus />
      </label>
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <button className="btn" onClick={close}>Cancel</button>
        <button className="btn primary" disabled={!n.trim()} onClick={() => onDone(n)}>Save</button>
      </div>
    </Modal>
  );
}

function Reclassify({ f, close, onDone }: { f: Finding; close: () => void; onDone: (b: { outcome: Outcome; note: string }) => void }) {
  const [o, setO] = useState<Outcome>(f.outcome === "ESCALATE" ? "FALLBACK" : "ESCALATE");
  const [n, setN] = useState("");
  return (
    <Modal title="Disagree With This Finding" onClose={close}>
      <p className="muted small">Your call wins. It's also recorded as a label so the playbook and model can be tuned against it.</p>
      <div className="choices">
        {(["ACCEPTABLE", "FALLBACK", "ESCALATE"] as Outcome[])
          .filter((x) => x !== f.outcome)
          .map((x) => (
            <label key={x} className={`choice ${o === x ? "on" : ""}`}>
              <input type="radio" checked={o === x} onChange={() => setO(x)} />
              Should Be {humanize(x)}
            </label>
          ))}
      </div>
      <textarea value={n} onChange={(e) => setN(e.target.value)} placeholder="Why?" />
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <button className="btn" onClick={close}>Cancel</button>
        <button className="btn primary" disabled={!n.trim()} onClick={() => onDone({ outcome: o, note: n })}>Save</button>
      </div>
    </Modal>
  );
}

function ExceptionForm({ f, close, onDone }: { f: Finding; close: () => void; onDone: (b: { title: string; rationale: string; compensatingControls: string; expiresAt: string }) => void }) {
  const def = new Date(Date.now() + 180 * 86_400_000).toISOString().slice(0, 10);
  const max = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
  const [b, setB] = useState({ title: f.title, rationale: "", compensatingControls: "", expiresAt: def });
  return (
    <Modal title="Grant Exception" onClose={close}>
      {f.severity === "CRITICAL" && <div className="banner warn small">Critical finding: only an executive can accept this risk.</div>}
      <label className="field">Title<input type="text" value={b.title} onChange={(e) => setB({ ...b, title: e.target.value })} /></label>
      <label className="field">Why Accept The Risk<textarea value={b.rationale} onChange={(e) => setB({ ...b, rationale: e.target.value })} /></label>
      <label className="field">Compensating Controls<textarea value={b.compensatingControls} onChange={(e) => setB({ ...b, compensatingControls: e.target.value })} /></label>
      <label className="field">Expires <span className="hint">12 months max. Reassessment is due by then.</span><input type="date" max={max} value={b.expiresAt} onChange={(e) => setB({ ...b, expiresAt: e.target.value })} /></label>
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <button className="btn" onClick={close}>Cancel</button>
        <button className="btn primary" disabled={!b.rationale.trim() || !b.compensatingControls.trim()} onClick={() => onDone({ ...b, expiresAt: new Date(b.expiresAt + "T23:59:59Z").toISOString() })}>Grant</button>
      </div>
    </Modal>
  );
}

function AddFinding({ cat, close, onDone }: { cat: string; close: () => void; onDone: (b: object) => void }) {
  const [b, setB] = useState({ title: "", outcome: "FALLBACK", severity: "MEDIUM", rationale: "" });
  return (
    <Modal title={`Add ${humanize(cat)} Finding`} onClose={close}>
      <p className="muted small">Something the playbook missed. It's tracked as a miss in the eval.</p>
      <label className="field">Title<input type="text" value={b.title} onChange={(e) => setB({ ...b, title: e.target.value })} /></label>
      <div className="form-grid">
        <label className="field">Outcome<select value={b.outcome} onChange={(e) => setB({ ...b, outcome: e.target.value })}>{["FALLBACK", "ESCALATE"].map((o) => <option key={o} value={o}>{humanize(o)}</option>)}</select></label>
        <label className="field">Severity<select value={b.severity} onChange={(e) => setB({ ...b, severity: e.target.value })}>{["LOW", "MEDIUM", "HIGH", "CRITICAL"].map((o) => <option key={o} value={o}>{humanize(o)}</option>)}</select></label>
      </div>
      <label className="field">Detail<textarea value={b.rationale} onChange={(e) => setB({ ...b, rationale: e.target.value })} /></label>
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <button className="btn" onClick={close}>Cancel</button>
        <button className="btn primary" disabled={b.title.trim().length < 3 || b.rationale.trim().length < 3} onClick={() => onDone({ ...b, category: cat })}>Add</button>
      </div>
    </Modal>
  );
}

/* ---------------------------------------------------------------- side panels */

function Cycle({ r }: { r: RequestDetail }) {
  const b = r.cycle.buckets;
  const total = r.cycle.elapsedMs || 1;
  const segs = [
    ["ACTIVE_REVIEW", "c-active", "Active review"],
    ["INTERNAL_QUEUE", "c-queue", "Internal queue"],
    ["VENDOR_WAIT", "c-vendor", "Vendor wait"],
    ["APPROVAL_QUEUE", "c-approval", "Final sign-off"],
  ] as const;
  return (
    <section className="card card-pad">
      <div className="spread">
        <h2>Where The Time Went</h2>
        <span className="mono">{days(r.cycle.elapsedMs / 86_400_000)}</span>
      </div>
      <div className="bar" style={{ marginTop: 12 }}>
        {segs.map(([k, c]) => (
          <span key={k} className={c} style={{ width: `${(b[k] / total) * 100}%` }} />
        ))}
      </div>
      <div className="legend">
        {segs.map(([k, c, label]) => (
          <span key={k}>
            <i className={c} />
            {label} {days(b[k] / 86_400_000)}
          </span>
        ))}
      </div>
    </section>
  );
}

function Evidence({ r, me, open, act }: Omit<Props, "setModal">) {
  const [type, setType] = useState(r.missingEvidence[0] ?? "MSA");
  const [expires, setExpires] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const docs = r.documents.filter((d) => d.current);
  const upload = async () => {
    if (!file) return;
    setBusy(true);
    const fd = new FormData();
    fd.append("type", type);
    if (expires) fd.append("expiresAt", expires);
    fd.append("file", file);
    await act(() => api(`/requests/${r.id}/documents`, { method: "POST", body: fd }), `${humanize(type)} uploaded and analyzed`);
    setFile(null);
    setBusy(false);
  };
  return (
    <section className="card">
      <div className="card-head">
        <h2>Evidence</h2>
        <span className="muted small">{r.requiredEvidence.length - r.missingEvidence.length} of {r.requiredEvidence.length} in</span>
      </div>
      <div className="card-pad stack" style={{ gap: 10 }}>
        {r.requiredEvidence.length === 0 && <p className="muted small">Nothing required for this tier.</p>}
        {r.requiredEvidence.map((t) => {
          const have = !r.missingEvidence.includes(t);
          return (
            <div key={t} className="row small" style={{ gap: 8 }}>
              <span className={`check ${have ? "yes" : "no"}`}>{have ? "✓" : ""}</span>
              {t === "SOC2" ? "SOC 2 or ISO 27001" : evidence(t)}
              {t === "QUESTIONNAIRE" && r.answers.length > 0 && <span className="muted">· {r.answers.length} answers</span>}
            </div>
          );
        })}
        {docs.length > 0 && <div className="divider" />}
        {docs.map((d) => (
          <div key={d.id} className="spread small">
            <div>
              <a href={`/api/documents/${d.id}/download`} style={{ fontWeight: 500 }}>{d.name}</a>
              <div className="muted">
                {evidence(d.type)} v{d.version} · {d.fromVendor ? "from vendor" : d.uploadedBy.split(" (")[0]}
                {d.expiresAt && ` · expires ${d.expiresAt.slice(0, 10)}`}
              </div>
            </div>
            <span className="mono muted" title={d.sha256}>{d.sha256.slice(0, 8)}</span>
          </div>
        ))}
        {open && (isReviewer(me) || me.role === "REQUESTER") && (
          <>
            <div className="divider" />
            <div className="form-grid">
              <label className="field">
                Type
                <select value={type} onChange={(e) => setType(e.target.value)}>
                  {["MSA", "DPA", "SOC2", "ISO27001", "PENTEST", "INSURANCE", "BCP", "OTHER"].map((t) => (
                    <option key={t} value={t}>{evidence(t)}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                Expires <span className="hint">Optional</span>
                <input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
              </label>
            </div>
            <input type="file" accept=".pdf,.docx,.txt,.md" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <button className="btn" disabled={!file || busy} onClick={upload}>
              {busy ? "Analyzing…" : "Upload"}
            </button>
          </>
        )}
      </div>
    </section>
  );
}

function Vendor({ r, me, open, act }: Omit<Props, "setModal">) {
  const [email, setEmail] = useState("");
  const [link, setLink] = useState("");
  const toast = useToast();
  const invite = async () => {
    try {
      const res = await api<{ url: string }>(`/requests/${r.id}/invites`, { method: "POST", json: { email } });
      setLink(res.url);
      setEmail("");
      act(async () => {});
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  return (
    <section className="card">
      <div className="card-head">
        <h2>Vendor</h2>
        <span className="muted small">{r.vendor.domain ?? ""}</span>
      </div>
      <div className="card-pad stack" style={{ gap: 10 }}>
        {r.invites.map((i) => (
          <div key={i.id} className="small spread">
            <span>{i.email}</span>
            <span className="muted">{i.lastUsedAt ? `opened ${when(i.lastUsedAt)}` : "not opened"}</span>
          </div>
        ))}
        {open && isReviewer(me) && (
          <div className="row" style={{ flexWrap: "nowrap" }}>
            <input type="email" placeholder="vendor contact email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <button className="btn" disabled={!/.+@.+\..+/.test(email)} onClick={invite}>Invite</button>
          </div>
        )}
        {link && (
          <div className="suggest small">
            Portal link (shown once):{" "}
            <a href={link} target="_blank" rel="noreferrer" className="mono" style={{ wordBreak: "break-all" }}>{link}</a>
          </div>
        )}
        {r.infoRequests.length > 0 && <div className="divider" />}
        {r.infoRequests.map((q) => (
          <div key={q.id} className="small stack" style={{ gap: 4 }}>
            <div className="spread">
              <strong>{humanize(q.taskType)} asked</strong>
              <span className="muted">{when(q.createdAt)}</span>
            </div>
            <p>{q.message}</p>
            {q.response ? <p className="muted">↳ {q.response}</p> : <span className="badge b-warn" style={{ width: "fit-content" }}>Waiting</span>}
          </div>
        ))}
      </div>
    </section>
  );
}

function Reasons({ r }: { r: RequestDetail }) {
  return (
    <section className="card card-pad">
      <h2>Why {humanize(r.tier)}</h2>
      <ul className="small" style={{ margin: "8px 0 0", paddingLeft: 18 }}>
        {r.reasons.map((x) => (
          <li key={x.rule + x.text}>
            <span className="mono muted">{x.rule}</span> {x.text}
          </li>
        ))}
      </ul>
      <p className="muted small" style={{ marginTop: 8 }}>Policy {r.policyVersion}</p>
    </section>
  );
}

function Exceptions({ r }: { r: RequestDetail }) {
  return (
    <section className="card">
      <div className="card-head"><h2>Exceptions</h2></div>
      <div className="card-pad stack" style={{ gap: 10 }}>
        {r.exceptions.map((e) => (
          <div key={e.id} className="small">
            <div className="spread"><strong>{e.title}</strong><span className="muted">until {e.expiresAt.slice(0, 10)}</span></div>
            <p>{e.rationale}</p>
            <p className="muted">Controls: {e.compensatingControls} · {e.approvedBy}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function Activity({ r }: { r: RequestDetail }) {
  return (
    <section className="card">
      <div className="card-head"><h2>Activity</h2></div>
      <div className="log">
        {r.audit.map((a) => (
          <div key={a.id}>
            <span className="muted">{when(a.at)}</span>
            <span>
              {a.actor.split(" (")[0]} <span className="muted">{a.action.replace(/[._]/g, " ")}</span>
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

function RequesterView({ r }: { r: RequestDetail }) {
  const waiting = r.tasks.filter((t) => t.status !== "DONE");
  return (
    <section className="card card-pad stack">
      <h2>What Happens Next</h2>
      <p className="small">
        {r.status !== "IN_REVIEW"
          ? "This request is closed."
          : waiting.length
            ? `Waiting on ${waiting.map((t) => humanize(t.type)).join(", ")}. Reviews run at the same time, so the slowest one sets the pace.`
            : "All reviews are done. Procurement gives the final sign-off."}
      </p>
      {r.missingEvidence.length > 0 && <p className="small muted">Still needed from the vendor: {r.missingEvidence.map(evidence).join(", ")}.</p>}
    </section>
  );
}
