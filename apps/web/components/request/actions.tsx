"use client";

import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";
import { Icon } from "../icons";
import { Modal } from "../primitives";
import { canDecide, isReviewer } from "../session";
import { effectiveOutcome, type PanelProps } from "./shared";

const LIFECYCLE_ROLES = ["PROCUREMENT", "ADMIN"];
const REDLINE_ROLES = ["LEGAL", "PRIVACY", "PROCUREMENT", "ADMIN"];
const CONTRACT_CATEGORIES = ["LEGAL", "PRIVACY"];

export function HeaderActions({ r, me, open, act, setModal }: PanelProps) {
  const close = () => setModal(null);
  const decider = open && canDecide(me);
  const canWithdraw = open && (r.requesterId === me.id || LIFECYCLE_ROLES.includes(me.role));
  const redlineReady =
    REDLINE_ROLES.includes(me.role) &&
    r.findings.some((f) => CONTRACT_CATEGORIES.includes(f.category) && f.status === "OPEN" && effectiveOutcome(f) !== "ACCEPTABLE" && f.citation && f.suggestion);
  const post = (path: string, json: object, ok: string) => act(() => api(`/requests/${r.id}/${path}`, { method: "POST", json }), ok);

  return (
    <div className="btn-group noprint">
      {redlineReady && (
        <a href={`/api/requests/${r.id}/redline`} className="btn" download>
          <Icon name="download" />
          Redline
        </a>
      )}
      {isReviewer(me) && (
        <Link href={`/requests/${r.id}/package`} className="btn">
          <Icon name="file" />
          Package
        </Link>
      )}
      {canWithdraw && (
        <button
          className={`btn ${decider ? "quiet" : "danger"}`}
          onClick={() => setModal(<ReasonModal title="Withdraw Request" action="Withdraw" required={false} placeholder="e.g. Team picked another tool" close={close} onDone={(note) => post("withdraw", { note }, "Withdrawn")} />)}
        >
          Withdraw
        </button>
      )}
      {decider && (
        <>
          <button
            className="btn danger"
            onClick={() => setModal(<ReasonModal title="Reject Request" action="Reject" required placeholder="e.g. Duplicates an approved vendor" close={close} onDone={(note) => post("decision", { decision: "REJECTED", note }, "Rejected")} />)}
          >
            Reject
          </button>
          <button
            className="btn approve"
            disabled={!r.gate.ready}
            aria-describedby={r.gate.ready ? undefined : "gate-title"}
            title={r.gate.ready ? undefined : r.gate.blockers.slice(0, 3).join(" · ")}
            onClick={() => post("decision", { decision: "APPROVED" }, "Approved. Requester notified.")}
          >
            <Icon name="check" />
            Approve Vendor
          </button>
        </>
      )}
    </div>
  );
}

function ReasonModal({ title, action, required, placeholder, close, onDone }: { title: string; action: string; required: boolean; placeholder: string; close: () => void; onDone: (note: string) => void }) {
  const [note, setNote] = useState("");
  return (
    <Modal
      title={title}
      onClose={close}
      footer={
        <>
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={required && !note.trim()} onClick={() => onDone(note)}>
            {action}
          </button>
        </>
      }
    >
      <div className="field">
        <label htmlFor="reason-note">{required ? "Reason" : "Reason (Optional)"}</label>
        <textarea id="reason-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder={placeholder} />
        <span className="hint">The requester sees this.</span>
      </div>
    </Modal>
  );
}
