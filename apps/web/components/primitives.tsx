"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { humanize, initials } from "@/lib/api";
import type { ListRow, Outcome, Tier } from "@/lib/types";
import { Icon, type IconName } from "./icons";

const TIER_CLASS: Record<Tier, string> = { FAST_LANE: "t1", STANDARD: "t2", ELEVATED: "t3" };

export function TierMark({ tier }: { tier: Tier }) {
  return (
    <span className={`tier ${TIER_CLASS[tier]}`}>
      <i aria-hidden="true">
        <b />
        <b />
        <b />
      </i>
      {humanize(tier)}
    </span>
  );
}
export const tierClass = (tier: Tier) => TIER_CLASS[tier];

const OUTCOME: Record<Outcome, [string, string]> = { ACCEPTABLE: ["b-ok", "Acceptable"], FALLBACK: ["b-wait", "Fallback"], ESCALATE: ["b-risk", "Escalate"] };
export function OutcomeBadge({ outcome }: { outcome: Outcome }) {
  const [cls, label] = OUTCOME[outcome];
  return <span className={`badge ${cls}`}>{label}</span>;
}

const STATUS: Record<string, string> = { APPROVED: "b-ok", REJECTED: "b-risk", IN_REVIEW: "b-accent", WITHDRAWN: "b-neutral" };
export function StatusBadge({ status }: { status: string }) {
  return <span className={`badge ${STATUS[status] ?? "b-neutral"}`}>{humanize(status)}</span>;
}

type LaneTask = ListRow["tasks"][number];
const laneState = (t: LaneTask) =>
  t.status === "DONE" ? (t.decision === "REJECTED" ? "rejected" : "done") : t.overdue ? "late" : t.status === "WAITING_VENDOR" ? "wait" : t.status === "ACTIVE" ? "active" : "queued";
const LANE_WORD: Record<string, string> = { rejected: "Rejected", done: "Done", late: "Overdue", wait: "Waiting On Vendor", active: "In Progress", queued: "Queued" };
const SHORT: Record<string, string> = { PROCUREMENT: "Proc", SECURITY: "Sec", PRIVACY: "Priv", LEGAL: "Legal", FINANCE: "Fin", EXECUTIVE: "Exec" };

export function Lanes({ tasks }: { tasks: LaneTask[] }) {
  const done = tasks.filter((t) => t.status === "DONE").length;
  return (
    <div className="lanes" role="img" aria-label={`${done} of ${tasks.length} reviews done. ${tasks.map((t) => `${humanize(t.type)}: ${LANE_WORD[laneState(t)]}`).join(". ")}`}>
      {tasks.map((t) => (
        <div key={t.type} className={`lane ${laneState(t)}`} title={`${humanize(t.type)} · ${LANE_WORD[laneState(t)]}`}>
          <span className="seg" />
          <span className="lbl">{SHORT[t.type] ?? humanize(t.type)}</span>
        </div>
      ))}
    </div>
  );
}

export function Monogram({ name, large }: { name: string; large?: boolean }) {
  return (
    <span className={`monogram ${large ? "lg" : ""}`} aria-hidden="true">
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

export function Avatar({ name, small }: { name: string; small?: boolean }) {
  return (
    <span className={`avatar ${small ? "sm" : ""}`} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

export function Empty({ icon, title, children }: { icon: IconName; title: string; children?: React.ReactNode }) {
  return (
    <div className="empty">
      <Icon name={icon} size={28} />
      <strong>{title}</strong>
      {children}
    </div>
  );
}

export function Skeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="card-pad stack" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton" style={{ height: 20, width: `${90 - i * 12}%` }} />
      ))}
    </div>
  );
}

export function Progress({ value, max, label }: { value: number; max: number; label: string }) {
  const pctDone = max ? Math.round((value / max) * 100) : 0;
  return (
    <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-label={label}>
      <span style={{ width: `${pctDone}%` }} />
    </div>
  );
}

export function Banner({ tone, icon, children }: { tone: "ok" | "warn" | "bad"; icon?: IconName; children: React.ReactNode }) {
  return (
    <div className={`banner ${tone}`} role={tone === "bad" ? "alert" : "status"}>
      <Icon name={icon ?? (tone === "ok" ? "check" : "alert")} />
      <div>{children}</div>
    </div>
  );
}

interface Toast { id: number; msg: string; err: boolean }
const ToastCtx = createContext<(msg: string, err?: boolean) => void>(() => undefined);
export const useToast = () => useContext(ToastCtx);
const TOAST_MS = 4000;

export function ToastHost({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(0);
  const show = useCallback((msg: string, err = false) => {
    const id = ++nextId.current;
    setToasts((t) => [...t, { id, msg, err }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), TOAST_MS);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.err ? "err" : ""}`}>
            <Icon name={t.err ? "alert" : "check"} />
            {t.msg}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

/** Focus moves into the dialog, Tab stays inside it, and focus returns to the opener on close. */
export function useDialogFocus(onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const node = ref.current;
    const preferred = node?.querySelector<HTMLElement>("[autofocus], textarea, input") ?? node?.querySelector<HTMLElement>(FOCUSABLE);
    preferred?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key !== "Tab" || !node) return;
      const items = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE));
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      opener?.focus();
    };
  }, [onClose]);
  return ref;
}

export function Modal({ title, onClose, children, footer }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  const ref = useDialogFocus(onClose);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title" ref={ref}>
        <div className="card-head">
          <h2 id="modal-title">{title}</h2>
          <button className="btn quiet icon" onClick={onClose} aria-label="Close">
            <Icon name="x" />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="card-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Chip({ type, name, checked, onChange, children, disabled }: { type: "checkbox" | "radio"; name: string; checked: boolean; onChange: () => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <label className={`chip ${type === "radio" ? "radio" : ""} ${checked ? "on" : ""}`}>
      <input type={type} name={name} checked={checked} onChange={onChange} disabled={disabled} />
      <span className="tick" aria-hidden="true">
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12.5 10 17 19 7" />
        </svg>
      </span>
      {children}
    </label>
  );
}

export function Switch({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="switch">
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="track" aria-hidden="true" />
      {children}
    </label>
  );
}

const MAX_UPLOAD_MB = 15;

export function Dropzone({ file, onFile, accept = ".pdf,.docx,.txt,.md" }: { file: File | null; onFile: (f: File | null) => void; accept?: string }) {
  const [over, setOver] = useState(false);
  return (
    <label
      className={`dropzone ${over ? "over" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onFile(e.dataTransfer.files[0] ?? null);
      }}
    >
      <input type="file" accept={accept} onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
      <Icon name={file ? "file" : "upload"} size={22} />
      {file ? (
        <span className="strong">{file.name}</span>
      ) : (
        <span>
          <span className="strong">Choose A File</span> <span className="muted">or drop it here</span>
        </span>
      )}
      <span className="muted small">PDF, DOCX or TXT · {MAX_UPLOAD_MB} MB max</span>
    </label>
  );
}

export function FileRow({ name, href, meta, aside }: { name: string; href?: string; meta: React.ReactNode; aside?: React.ReactNode }) {
  const ext = name.split(".").pop()?.slice(0, 4) ?? "";
  return (
    <div className="file-row">
      <span className="ext" aria-hidden="true">
        {ext}
      </span>
      <div style={{ minWidth: 0 }}>
        {href ? <a href={href}>{name}</a> : <span className="strong">{name}</span>}
        <div className="muted small">{meta}</div>
      </div>
      {aside}
    </div>
  );
}

/** A filter value mirrored into the query string so back, refresh and shared links keep it. */
export function useUrlParam<T extends string>(key: string, allowed: readonly T[], fallback: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(fallback);

  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get(key);
    if (fromUrl && (allowed as readonly string[]).includes(fromUrl)) setValue(fromUrl as T);
  }, [key, allowed]);

  const update = useCallback(
    (next: T) => {
      setValue(next);
      const url = new URL(window.location.href);
      if (next === fallback) url.searchParams.delete(key);
      else url.searchParams.set(key, next);
      window.history.replaceState(window.history.state, "", url);
    },
    [key, fallback],
  );

  return [value, update];
}
