"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { api, humanize } from "@/lib/api";
import type { Finding, Outcome } from "@/lib/types";
import { Icon } from "../icons";
import { Chip, Empty, Modal, OutcomeBadge, Switch } from "../primitives";
import { canActOnFinding, effectiveOutcome, outcomeClass, predictFindingAction, type FindingAction, type PanelProps } from "./shared";

const CATEGORIES = ["LEGAL", "PRIVACY", "SECURITY"] as const;
type Category = (typeof CATEGORIES)[number];
const OUTCOME_ORDER: Record<Outcome, number> = { ESCALATE: 0, FALLBACK: 1, ACCEPTABLE: 2 };

export function Findings({ r, me, open, act, setModal, focusId, showInDocument }: PanelProps & { focusId: string | null; showInDocument: (id: string) => void }) {
  const flagged = (c: Category) => r.findings.filter((f) => f.category === c && effectiveOutcome(f) !== "ACCEPTABLE" && f.status === "OPEN").length;
  const focused = r.findings.find((f) => f.id === focusId);
  const [category, setCategory] = useState<Category>(() => (focused?.category as Category) ?? CATEGORIES.find((c) => flagged(c) > 0) ?? "LEGAL");
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    if (focused) setCategory(focused.category);
  }, [focused]);

  const list = useMemo(
    () =>
      r.findings
        .filter((f) => f.category === category && (showAll || effectiveOutcome(f) !== "ACCEPTABLE" || f.id === focusId))
        .sort((a, b) => Number(a.status !== "OPEN") - Number(b.status !== "OPEN") || OUTCOME_ORDER[effectiveOutcome(a)] - OUTCOME_ORDER[effectiveOutcome(b)]),
    [r.findings, category, showAll, focusId],
  );
  const hasContract = r.documents.some((d) => d.type === "MSA" && d.current);

  return (
    <>
      <div className="spread" style={{ padding: "12px 20px", borderBottom: "1px solid var(--border)", flexWrap: "wrap" }}>
        <div className="segmented" role="radiogroup" aria-label="Finding category">
          {CATEGORIES.map((c) => (
            <label key={c}>
              <input type="radio" name="category" checked={category === c} onChange={() => setCategory(c)} />
              {humanize(c)}
              {flagged(c) > 0 && <span className="muted tnum">&nbsp;{flagged(c)}</span>}
            </label>
          ))}
        </div>
        <div className="row" style={{ gap: 16 }}>
          <Switch checked={showAll} onChange={setShowAll}>
            <span className="small">Show Acceptable</span>
          </Switch>
          {open && canActOnFinding(me, category) && (
            <button
              className="btn sm"
              onClick={() =>
                setModal(<AddFinding category={category} close={() => setModal(null)} onDone={(b) => act(() => api(`/requests/${r.id}/findings`, { method: "POST", json: b }), "Added. Logged as a machine miss.")} />)
              }
            >
              <Icon name="plus" />
              Add Finding
            </button>
          )}
        </div>
      </div>
      {category !== "SECURITY" && !hasContract ? (
        <Empty icon="file" title="No Contract Yet">
          <span className="small">Upload the MSA under Evidence to run the playbook.</span>
        </Empty>
      ) : list.length === 0 ? (
        <Empty icon="check" title="Nothing Flagged" />
      ) : (
        list.map((f) => <FindingRow key={f.id} f={f} r={r} me={me} open={open} act={act} setModal={setModal} focused={f.id === focusId} showInDocument={showInDocument} />)
      )}
    </>
  );
}

function FindingRow({ f, r, me, open, act, setModal, focused, showInDocument }: PanelProps & { f: Finding; focused: boolean; showInDocument: (id: string) => void }) {
  const ref = useRef<HTMLElement>(null);
  const outcome = effectiveOutcome(f);
  const closed = f.status !== "OPEN";

  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focused]);

  return (
    <article ref={ref} className={`finding ${outcomeClass(outcome)} ${closed ? "closed" : ""} ${focused ? "flash" : ""}`} aria-labelledby={`finding-${f.id}`}>
      <span className="rule" aria-hidden="true" />
      <div className="body">
        <div className="head">
          <div>
            <div className="title" id={`finding-${f.id}`}>
              {f.title}
            </div>
            <div className="meta">
              <OutcomeBadge outcome={outcome} />
              {f.severity !== "INFO" && <span className="muted small">{humanize(f.severity)}</span>}
              {f.reviewerOutcome && <span className="badge b-ghost plain">Was {humanize(f.outcome)}</span>}
              {f.source === "AI" && (
                <span className="badge b-accent plain" title="Model second opinion, kept because it disagreed with the rules">
                  <Icon name="spark" size={12} />
                  AI · {Math.round(f.confidence * 100)}%
                </span>
              )}
              {f.source === "HUMAN" && <span className="badge b-ghost plain">Reviewer Added</span>}
            </div>
          </div>
          {closed && <span className="badge b-neutral">{humanize(f.status)}</span>}
        </div>
        <p style={{ color: "var(--text-2)" }}>{f.rationale}</p>
        {f.citation && <blockquote className="cite">{f.citation.quote}</blockquote>}
        {f.suggestion && !closed && (
          <div className="playbook">
            <Icon name="book" />
            <div>
              <div className="small strong" style={{ marginBottom: 2 }}>
                Playbook Language
              </div>
              {f.suggestion}
            </div>
          </div>
        )}
        {f.resolutionNote && (
          <p className="resolution">
            <span className="strong">{f.resolvedBy}</span> · {f.resolutionNote}
          </p>
        )}
        <FindingActions f={f} r={r} me={me} open={open} act={act} setModal={setModal} showInDocument={showInDocument} />
      </div>
    </article>
  );
}

function FindingActions({ f, r, me, open, act, setModal, showInDocument }: PanelProps & { f: Finding; showInDocument: (id: string) => void }) {
  const outcome = effectiveOutcome(f);
  const can = open && canActOnFinding(me, f.category);
  const closed = f.status !== "OPEN";
  const close = () => setModal(null);
  const post = (body: FindingAction, ok: string) => act(() => api(`/findings/${f.id}`, { method: "POST", json: body }), ok, (current) => predictFindingAction(current, f.id, body, me.name));
  return (
      <div className="btn-group">
        {f.citation && f.documentId && (
          <button className="btn sm quiet" onClick={() => showInDocument(f.id)}>
            <Icon name="file" />
            Show In Document
          </button>
        )}
        {can && !closed && (
          <>
            <button
              className="btn sm"
              onClick={() =>
                outcome === "ESCALATE"
                  ? setModal(<NoteModal title="Accept As-Is" label="Why Is This OK Here" placeholder="e.g. Low-volume pilot, no production data" close={close} onDone={(note) => post({ action: "ACCEPT", note }, "Accepted")} />)
                  : post({ action: "ACCEPT" }, "Accepted")
              }
            >
              <Icon name="check" />
              Accept
            </button>
            <button className="btn sm" onClick={() => setModal(<NoteModal title="Mark Resolved" label="How It Was Fixed" placeholder="e.g. Vendor agreed to a 12-month cap" close={close} onDone={(note) => post({ action: "RESOLVE", note }, "Resolved")} />)}>
              Resolved
            </button>
            <button className="btn sm" onClick={() => setModal(<Reclassify f={f} close={close} onDone={(b) => post({ action: "RECLASSIFY", ...b }, "Reclassified. Logged for the eval.")} />)}>
              Disagree
            </button>
            {outcome === "ESCALATE" && (
              <button
                className="btn sm"
                onClick={() => setModal(<ExceptionForm f={f} close={close} onDone={(b) => act(() => api(`/requests/${r.id}/exceptions`, { method: "POST", json: { ...b, findingId: f.id } }), "Exception granted")} />)}
              >
                Grant Exception
              </button>
            )}
          </>
        )}
        {can && closed && f.resolvedBy !== "system" && (
          <button className="btn sm quiet" onClick={() => post({ action: "REOPEN" }, "Reopened")}>
            Reopen
          </button>
        )}
      </div>
  );
}

function Footer({ close, disabled, onSave, label = "Save" }: { close: () => void; disabled: boolean; onSave: () => void; label?: string }) {
  return (
    <>
      <button className="btn" onClick={close}>
        Cancel
      </button>
      <button className="btn primary" disabled={disabled} onClick={onSave}>
        {label}
      </button>
    </>
  );
}

function NoteModal({ title, label, placeholder, close, onDone }: { title: string; label: string; placeholder: string; close: () => void; onDone: (n: string) => void }) {
  const [n, setN] = useState("");
  return (
    <Modal title={title} onClose={close} footer={<Footer close={close} disabled={!n.trim()} onSave={() => onDone(n)} />}>
      <div className="field">
        <label htmlFor="note">{label}</label>
        <textarea id="note" value={n} onChange={(e) => setN(e.target.value)} placeholder={placeholder} />
      </div>
    </Modal>
  );
}

function Reclassify({ f, close, onDone }: { f: Finding; close: () => void; onDone: (b: { outcome: Outcome; note: string }) => void }) {
  const [o, setO] = useState<Outcome>(f.outcome === "ESCALATE" ? "FALLBACK" : "ESCALATE");
  const [n, setN] = useState("");
  return (
    <Modal title="Disagree" onClose={close} footer={<Footer close={close} disabled={!n.trim()} onSave={() => onDone({ outcome: o, note: n })} />}>
      <div className="chips">
        {(["ACCEPTABLE", "FALLBACK", "ESCALATE"] as Outcome[])
          .filter((x) => x !== f.outcome)
          .map((x) => (
            <Chip key={x} type="radio" name="outcome" checked={o === x} onChange={() => setO(x)}>
              Should Be {humanize(x)}
            </Chip>
          ))}
      </div>
      <div className="field">
        <label htmlFor="why">Why</label>
        <textarea id="why" value={n} onChange={(e) => setN(e.target.value)} placeholder="e.g. Cap is 2x fees, within our fallback" />
        <span className="hint">Your call wins and becomes an eval label.</span>
      </div>
    </Modal>
  );
}

const DEFAULT_EXCEPTION_DAYS = 180;
const MAX_EXCEPTION_DAYS = 365;
const isoDay = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

function ExceptionForm({ f, close, onDone }: { f: Finding; close: () => void; onDone: (b: { title: string; rationale: string; compensatingControls: string; expiresAt: string }) => void }) {
  const [b, setB] = useState({ title: f.title, rationale: "", compensatingControls: "", expiresAt: isoDay(DEFAULT_EXCEPTION_DAYS) });
  return (
    <Modal
      title="Grant Exception"
      onClose={close}
      footer={<Footer close={close} label="Grant" disabled={!b.rationale.trim() || !b.compensatingControls.trim()} onSave={() => onDone({ ...b, expiresAt: new Date(`${b.expiresAt}T23:59:59Z`).toISOString() })} />}
    >
      {f.severity === "CRITICAL" && <div className="banner warn small">Critical. Executive sign-off only.</div>}
      <div className="field">
        <label htmlFor="ex-title">Title</label>
        <input id="ex-title" type="text" value={b.title} onChange={(e) => setB({ ...b, title: e.target.value })} />
      </div>
      <div className="field">
        <label htmlFor="ex-why">Why Accept The Risk</label>
        <textarea id="ex-why" value={b.rationale} onChange={(e) => setB({ ...b, rationale: e.target.value })} placeholder="e.g. Pilot limited to 20 users for 90 days" />
      </div>
      <div className="field">
        <label htmlFor="ex-controls">Compensating Controls</label>
        <textarea id="ex-controls" value={b.compensatingControls} onChange={(e) => setB({ ...b, compensatingControls: e.target.value })} placeholder="e.g. SSO enforced, no exports, quarterly access review" />
      </div>
      <div className="field">
        <label htmlFor="ex-expires">Expires</label>
        <input id="ex-expires" type="date" max={isoDay(MAX_EXCEPTION_DAYS)} value={b.expiresAt} onChange={(e) => setB({ ...b, expiresAt: e.target.value })} />
        <span className="hint">12 months max</span>
      </div>
    </Modal>
  );
}

function AddFinding({ category, close, onDone }: { category: string; close: () => void; onDone: (b: object) => void }) {
  const [b, setB] = useState({ title: "", outcome: "FALLBACK", severity: "MEDIUM", rationale: "" });
  return (
    <Modal
      title={`Add ${humanize(category)} Finding`}
      onClose={close}
      footer={<Footer close={close} label="Add" disabled={b.title.trim().length < 3 || b.rationale.trim().length < 3} onSave={() => onDone({ ...b, category })} />}
    >
      <div className="field">
        <label htmlFor="af-title">Title</label>
        <input id="af-title" type="text" value={b.title} onChange={(e) => setB({ ...b, title: e.target.value })} placeholder="e.g. No breach notice window" />
      </div>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="af-outcome">Outcome</label>
          <select id="af-outcome" value={b.outcome} onChange={(e) => setB({ ...b, outcome: e.target.value })}>
            {["FALLBACK", "ESCALATE"].map((o) => (
              <option key={o} value={o}>
                {humanize(o)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="af-sev">Severity</label>
          <select id="af-sev" value={b.severity} onChange={(e) => setB({ ...b, severity: e.target.value })}>
            {["LOW", "MEDIUM", "HIGH", "CRITICAL"].map((o) => (
              <option key={o} value={o}>
                {humanize(o)}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="field">
        <label htmlFor="af-detail">Detail</label>
        <textarea id="af-detail" value={b.rationale} onChange={(e) => setB({ ...b, rationale: e.target.value })} />
        <span className="hint">Counts as a machine miss in the eval.</span>
      </div>
    </Modal>
  );
}
