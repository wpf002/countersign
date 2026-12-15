"use client";

import { date, humanize, pct } from "@/lib/api";
import type { Outcome } from "@/lib/types";
import { Banner, OutcomeBadge, Switch } from "./primitives";

export interface Clause { key: string; title: string; preferred: string; fallback: string; unacceptable: string; suggestion: string; enabled: boolean }
export interface Limits { preferredLaw: string[]; [key: string]: number | string[] }
export const limitValue = (limits: Limits, key: string): number => {
  const v = limits[key];
  return typeof v === "number" ? v : Number.NaN;
};
export interface Draft { clauses: Clause[]; limits: Limits }
export interface LimitField { key: string; clause: string; label: string; unit: "months" | "hours" | "days" | "years" | "usd" | "percent"; min: number; max: number }
export interface Report { n: number; precision: number | null; highSeverityRecall: number | null; criticalMisses: { docId: string; key: string }[]; passes: boolean | null }
export interface Change { docId: string; key: string; before: Outcome; after: Outcome; gold: Outcome | null }
export interface CheckResult { errors: string[]; goldDocuments: number; report: Report | null; baseline: Report | null; changes: Change[] }
export interface VersionRow { number: number; version: string; note: string; publishedBy: string; createdAt: string; evaluation: { passes: boolean | null } | null }

const GOVERNING_LAW = "GOVERNING_LAW";
const UNIT_SUFFIX: Record<LimitField["unit"], string> = { months: "Months", hours: "Hours", days: "Days", years: "Years", usd: "USD", percent: "%" };

export function ClauseList({ clauses, edited, selected, onSelect }: { clauses: Clause[]; edited: Set<string>; selected: string; onSelect: (key: string) => void }) {
  return (
    <nav className="pb-list" aria-label="Clauses">
      {clauses.map((c) => (
        <button key={c.key} type="button" aria-current={c.key === selected ? "true" : undefined} onClick={() => onSelect(c.key)}>
          <span className={c.enabled ? "" : "muted"}>{c.title}</span>
          <span className="row" style={{ gap: 6 }}>
            {edited.has(c.key) && <span className="badge b-accent">Edited</span>}
            {!c.enabled && <span className="badge b-ghost">Off</span>}
          </span>
        </button>
      ))}
    </nav>
  );
}

function TextField({ id, label, value, readOnly, rows, onChange }: { id: string; label: string; value: string; readOnly: boolean; rows?: number; onChange: (v: string) => void }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {rows ? (
        <textarea id={id} rows={rows} value={value} readOnly={readOnly} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input id={id} type="text" value={value} readOnly={readOnly} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  );
}

function LimitInput({ field, value, readOnly, onChange }: { field: LimitField; value: number; readOnly: boolean; onChange: (v: number) => void }) {
  const id = `limit-${field.key}`;
  const input = <input id={id} type="number" min={field.min} max={field.max} step="any" value={Number.isFinite(value) ? value : ""} readOnly={readOnly} onChange={(e) => onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))} />;
  return (
    <div className="field">
      <label htmlFor={id}>
        {field.label} <span className="hint">{UNIT_SUFFIX[field.unit]}</span>
      </label>
      {field.unit === "usd" ? (
        <div className="prefix-input">
          <span aria-hidden="true">$</span>
          {input}
        </div>
      ) : (
        input
      )}
    </div>
  );
}

export function ClauseEditor({ clause, fields, limits, readOnly, onClause, onLimit, onLaw }: {
  clause: Clause;
  fields: LimitField[];
  limits: Limits;
  readOnly: boolean;
  onClause: (patch: Partial<Clause>) => void;
  onLimit: (key: string, value: number) => void;
  onLaw: (law: string[]) => void;
}) {
  const own = fields.filter((f) => f.clause === clause.key);
  const id = (name: string) => `${clause.key}-${name}`;
  return (
    <div className="stack pb-editor">
      <div className="spread">
        <h2>{clause.title || humanize(clause.key)}</h2>
        {!readOnly && (
          <Switch checked={clause.enabled} onChange={(enabled) => onClause({ enabled })}>
            Enabled
          </Switch>
        )}
      </div>
      <TextField id={id("title")} label="Title" value={clause.title} readOnly={readOnly} onChange={(title) => onClause({ title })} />
      {(own.length > 0 || clause.key === GOVERNING_LAW) && (
        <div className="form-grid pb-limits">
          {own.map((f) => (
            <LimitInput key={f.key} field={f} value={limitValue(limits, f.key)} readOnly={readOnly} onChange={(v) => onLimit(f.key, v)} />
          ))}
          {clause.key === GOVERNING_LAW && (
            <div className="field full">
              <label htmlFor="preferred-law">
                Preferred Law <span className="hint">Comma Separated</span>
              </label>
              <input id="preferred-law" type="text" value={limits.preferredLaw.join(", ")} readOnly={readOnly} onChange={(e) => onLaw(e.target.value.split(",").map((s) => s.trimStart()))} />
            </div>
          )}
        </div>
      )}
      <TextField id={id("preferred")} label="Preferred" value={clause.preferred} readOnly={readOnly} rows={2} onChange={(preferred) => onClause({ preferred })} />
      <TextField id={id("fallback")} label="Fallback" value={clause.fallback} readOnly={readOnly} rows={2} onChange={(fallback) => onClause({ fallback })} />
      <TextField id={id("unacceptable")} label="Unacceptable" value={clause.unacceptable} readOnly={readOnly} rows={2} onChange={(unacceptable) => onClause({ unacceptable })} />
      <TextField id={id("suggestion")} label="Playbook Language" value={clause.suggestion} readOnly={readOnly} rows={5} onChange={(suggestion) => onClause({ suggestion })} />
    </div>
  );
}

function Metric({ label, before, after, good }: { label: string; before: string; after: string; good: boolean }) {
  return (
    <div className="spread small">
      <span className="muted">{label}</span>
      <span className="tnum">
        <span className="muted">{before} → </span>
        <span className={good ? "strong" : "risk-label risk"}>{after}</span>
      </span>
    </div>
  );
}

export function CheckSummary({ result, titles }: { result: CheckResult; titles: Map<string, string> }) {
  if (result.errors.length) {
    return (
      <Banner tone="bad">
        <ul className="pb-errors">{result.errors.map((e) => <li key={e}>{e}</li>)}</ul>
      </Banner>
    );
  }
  if (!result.report || !result.baseline) return <Banner tone="warn">No gold set installed. Publishing skips the check.</Banner>;
  const { report, baseline } = result;
  return (
    <div className="stack-sm">
      {report.passes ? <Banner tone="ok">Passes On {result.goldDocuments} Gold Contracts</Banner> : <Banner tone="bad">Fails The Gold-Set Bar</Banner>}
      <Metric label="High-Severity Recall" before={pct(baseline.highSeverityRecall)} after={pct(report.highSeverityRecall)} good={(report.highSeverityRecall ?? 0) >= (baseline.highSeverityRecall ?? 0)} />
      <Metric label="Precision" before={pct(baseline.precision)} after={pct(report.precision)} good={(report.precision ?? 0) >= (baseline.precision ?? 0)} />
      <Metric label="Missed Escalations" before={String(baseline.criticalMisses.length)} after={String(report.criticalMisses.length)} good={report.criticalMisses.length === 0} />
      <div className="divider" />
      <div className="strong small">{result.changes.length ? `${result.changes.length} Outcome Changes` : "No Outcome Changes"}</div>
      <ul className="pb-changes">
        {result.changes.map((c) => (
          <li key={`${c.docId}-${c.key}`}>
            <div className="small">
              <span className="strong">{titles.get(c.key) ?? humanize(c.key)}</span> <span className="muted mono">{c.docId}</span>
            </div>
            <div className="row small">
              <OutcomeBadge outcome={c.before} /> → <OutcomeBadge outcome={c.after} />
              {c.gold && (c.after === c.gold ? <span className="muted">Matches Gold</span> : <span className="risk-label risk">Gold: {humanize(c.gold)}</span>)}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function History({ versions, active, canEdit, onLoad }: { versions: VersionRow[]; active: number | null; canEdit: boolean; onLoad: (n: number) => void }) {
  if (!versions.length) return <p className="muted small" style={{ margin: 0 }}>Built-In Playbook. No Versions Yet.</p>;
  return (
    <ul className="pb-history">
      {versions.map((v) => (
        <li key={v.number}>
          <div className="spread">
            <span className="strong tnum">v{v.number}</span>
            {v.number === active ? <span className="badge b-ok">In Force</span> : canEdit && <button type="button" className="btn sm quiet" onClick={() => onLoad(v.number)}>Load</button>}
          </div>
          <div className="small">{v.note}</div>
          <div className="muted small">
            {v.publishedBy.split(" (")[0]} · {date(v.createdAt)}
          </div>
        </li>
      ))}
    </ul>
  );
}
