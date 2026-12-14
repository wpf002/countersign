"use client";

import { useState } from "react";
import { api, humanize, relative, when } from "@/lib/api";
import type { Task } from "@/lib/types";
import { Icon, type IconName } from "../icons";
import { Chip, Modal } from "../primitives";
import { NON_VENDOR_REVIEWS, canActOnTask, type PanelProps } from "./shared";

const REVIEW_ICON: Record<string, IconName> = { LEGAL: "scale", SECURITY: "shield", PRIVACY: "user", PROCUREMENT: "ticket", FINANCE: "chart", EXECUTIVE: "spark" };

export function Reviews({ r, me, open, act, setModal }: PanelProps) {
  const done = r.tasks.filter((t) => t.status === "DONE").length;
  return (
    <section className="card">
      <div className="card-head">
        <h2>Reviews</h2>
        <span className="muted small tnum">
          {done} of {r.tasks.length} Done
        </span>
      </div>
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {r.tasks.map((t) => (
          <ReviewRow key={t.id} t={t} mine={open && canActOnTask(me, t.type)} requestId={r.id} act={act} setModal={setModal} />
        ))}
      </ul>
    </section>
  );
}

function ReviewRow({ t, mine, requestId, act, setModal }: { t: Task; mine: boolean; requestId: string; act: PanelProps["act"]; setModal: PanelProps["setModal"] }) {
  const late = t.status !== "DONE" && new Date(t.slaDueAt) < new Date();
  const close = () => setModal(null);
  return (
    <li className="qrow">
      <div className="row" style={{ gap: 12, flexWrap: "nowrap", alignItems: "flex-start" }}>
        <span className="monogram" aria-hidden="true">
          <Icon name={REVIEW_ICON[t.type] ?? "file"} />
        </span>
        <div style={{ minWidth: 0 }}>
          <div className="row">
            <span className="strong">{humanize(t.type)}</span>
            {t.depth === "LIGHT" && <span className="badge b-ghost plain">Light</span>}
            <TaskState t={t} late={late} />
          </div>
          <div className="muted small" style={{ marginTop: 2 }}>
            {t.status === "DONE"
              ? [t.reviewer?.name ?? "Closed", t.completedAt && when(t.completedAt), t.minutes != null && `${t.minutes} min`].filter(Boolean).join(" · ")
              : [`Due ${relative(t.slaDueAt)}`, t.reviewer?.name].filter(Boolean).join(" · ")}
          </div>
          {t.note && <p className="small" style={{ marginTop: 4, color: "var(--text-2)" }}>{t.note}</p>}
        </div>
      </div>
      {mine && (
        <div className="btn-group">
          {t.status === "QUEUED" && (
            <button className="btn sm" onClick={() => act(() => api(`/tasks/${t.id}/start`, { method: "POST" }), "Review started")}>
              Start
            </button>
          )}
          {(t.status === "ACTIVE" || t.status === "QUEUED") && !NON_VENDOR_REVIEWS.includes(t.type) && (
            <button
              className="btn sm"
              onClick={() =>
                setModal(<AskVendor type={t.type} close={close} onDone={(message) => act(() => api(`/requests/${requestId}/ask-vendor`, { method: "POST", json: { taskType: t.type, message } }), "Sent to vendor")} />)
              }
            >
              Ask Vendor
            </button>
          )}
          {t.status !== "DONE" && (
            <button className="btn sm primary" onClick={() => setModal(<CompleteTask t={t} close={close} onDone={(b) => act(() => api(`/tasks/${t.id}/complete`, { method: "POST", json: b }), `${humanize(t.type)} review done`)} />)}>
              Complete
            </button>
          )}
          {t.status === "DONE" && (
            <button className="btn sm quiet" onClick={() => act(() => api(`/tasks/${t.id}/reopen`, { method: "POST" }), "Reopened")}>
              Reopen
            </button>
          )}
        </div>
      )}
    </li>
  );
}

function TaskState({ t, late }: { t: Task; late: boolean }) {
  if (t.status === "DONE") {
    const cls = t.decision === "REJECTED" ? "b-risk" : t.decision === "APPROVED_WITH_CONDITIONS" ? "b-wait" : "b-ok";
    return <span className={`badge ${cls}`}>{t.decision ? humanize(t.decision) : "Closed"}</span>;
  }
  if (t.status === "WAITING_VENDOR") return <span className="badge b-wait">Waiting On Vendor</span>;
  if (late) return <span className="badge b-risk">Overdue</span>;
  return <span className={`badge ${t.status === "ACTIVE" ? "b-accent" : "b-neutral"}`}>{t.status === "ACTIVE" ? "In Progress" : "Queued"}</span>;
}

const DECISIONS = ["APPROVED", "APPROVED_WITH_CONDITIONS", "REJECTED"] as const;

function CompleteTask({ t, close, onDone }: { t: Task; close: () => void; onDone: (b: { decision: string; note?: string; minutes?: number }) => void }) {
  const [decision, setDecision] = useState<(typeof DECISIONS)[number]>("APPROVED");
  const [note, setNote] = useState("");
  const [minutes, setMinutes] = useState("");
  const needsNote = decision !== "APPROVED";
  return (
    <Modal
      title={`Complete ${humanize(t.type)}`}
      onClose={close}
      footer={
        <>
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={needsNote && !note.trim()} onClick={() => onDone({ decision, note: note || undefined, minutes: minutes ? Number(minutes) : undefined })}>
            Save Decision
          </button>
        </>
      }
    >
      <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="label" style={{ marginBottom: 8 }}>
          Decision
        </legend>
        <div className="chips">
          {DECISIONS.map((d) => (
            <Chip key={d} type="radio" name="decision" checked={decision === d} onChange={() => setDecision(d)}>
              {humanize(d)}
            </Chip>
          ))}
        </div>
      </fieldset>
      <div className="field">
        <label htmlFor="task-note">
          Note {!needsNote && <span className="hint">Optional</span>}
        </label>
        <textarea id="task-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder={decision === "REJECTED" ? "e.g. No SOC 2 and no plan to get one" : "e.g. Renew DPA at 12 months"} />
      </div>
      <div className="field">
        <label htmlFor="task-minutes">
          Minutes Spent <span className="hint">Optional</span>
        </label>
        <input id="task-minutes" type="number" min={0} value={minutes} onChange={(e) => setMinutes(e.target.value)} placeholder="e.g. 45" />
      </div>
    </Modal>
  );
}

function AskVendor({ type, close, onDone }: { type: string; close: () => void; onDone: (m: string) => void }) {
  const [m, setM] = useState("");
  return (
    <Modal
      title="Ask The Vendor"
      onClose={close}
      footer={
        <>
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={m.trim().length < 5} onClick={() => onDone(m)}>
            <Icon name="send" />
            Send
          </button>
        </>
      }
    >
      <div className="field">
        <label htmlFor="ask-msg">Question</label>
        <textarea id="ask-msg" value={m} onChange={(e) => setM(e.target.value)} placeholder="e.g. Please send your 2026 pen test summary" />
        <span className="hint">{humanize(type)} pauses on vendor time until they reply.</span>
      </div>
    </Modal>
  );
}
