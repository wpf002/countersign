"use client";

import { useCallback, useEffect, useState } from "react";
import { date, evidence, humanize } from "@/lib/api";
import type { ResidualRisk, VendorRow, VendorStanding } from "@/lib/types";
import { Chip, Modal, TierMark } from "./primitives";
import { RiskLabel } from "./request/rail";
import { SIGNAL_RANK, SignalsCell } from "./vendor-signals";

export const STANDING: Record<VendorStanding, [string, string]> = {
  CURRENT: ["b-ok", "Current"],
  DUE_SOON: ["b-wait", "Reassess Soon"],
  OVERDUE: ["b-risk", "Reassess Overdue"],
  IN_REVIEW: ["b-accent", "In Review"],
  REJECTED: ["b-neutral", "Rejected"],
  WITHDRAWN: ["b-neutral", "Withdrawn"],
};

export const FILTER_KEYS = ["all", "attention", "approved"] as const;
export type Filter = (typeof FILTER_KEYS)[number];
export const FILTERS: [Filter, string][] = [
  ["all", "All"],
  ["attention", "Needs Reassessment"],
  ["approved", "Approved"],
];

const TIER_RANK = { FAST_LANE: 0, STANDARD: 1, ELEVATED: 2 } as const;
const RISK_RANK: Record<ResidualRisk, number> = { LOW: 0, MODERATE: 1, HIGH: 2 };
const STANDING_RANK: Record<VendorStanding, number> = { OVERDUE: 0, DUE_SOON: 1, IN_REVIEW: 2, CURRENT: 3, REJECTED: 4, WITHDRAWN: 5 };
const time = (s: string | null) => (s ? new Date(s).getTime() : null);
const dash = <span className="muted">–</span>;

interface Column {
  key: string;
  label: string;
  numeric: boolean;
  byDefault: boolean;
  sortValue: (v: VendorRow) => number | string | null;
  render: (v: VendorRow) => React.ReactNode;
}

function ReassessCell({ vendor: v }: { vendor: VendorRow }) {
  if (!v.reassessBy) return dash;
  return (
    <>
      <div>{date(v.reassessBy)}</div>
      {v.daysUntilReassess != null && <div className="muted small">{v.daysUntilReassess < 0 ? `${-v.daysUntilReassess}d late` : `${v.daysUntilReassess}d left`}</div>}
    </>
  );
}

function EvidenceCell({ vendor: v }: { vendor: VendorRow }) {
  if (!v.nextEvidenceExpiry) return dash;
  return (
    <>
      <div>{date(v.nextEvidenceExpiry)}</div>
      {v.renewal && <div className="muted small">{evidence(v.renewal.type)} Requested</div>}
    </>
  );
}

export const COLUMNS: Column[] = [
  { key: "tier", label: "Tier", numeric: false, byDefault: true, sortValue: (v) => TIER_RANK[v.latest.tier], render: (v) => <TierMark tier={v.latest.tier} /> },
  { key: "standing", label: "Standing", numeric: false, byDefault: true, sortValue: (v) => STANDING_RANK[v.standing], render: (v) => <span className={`badge ${STANDING[v.standing][0]}`}>{STANDING[v.standing][1]}</span> },
  { key: "risk", label: "Risk", numeric: false, byDefault: true, sortValue: (v) => RISK_RANK[v.residualRisk], render: (v) => <RiskLabel risk={v.residualRisk} /> },
  { key: "reassessBy", label: "Reassess By", numeric: true, byDefault: true, sortValue: (v) => time(v.reassessBy), render: (v) => <ReassessCell vendor={v} /> },
  { key: "evidenceExpiry", label: "Next Evidence Expiry", numeric: true, byDefault: true, sortValue: (v) => time(v.nextEvidenceExpiry), render: (v) => <EvidenceCell vendor={v} /> },
  { key: "signals", label: "Signals", numeric: false, byDefault: true, sortValue: (v) => (v.signals ? SIGNAL_RANK[v.signals.status] : null), render: (v) => <SignalsCell vendor={v} /> },
  { key: "requests", label: "Requests", numeric: true, byDefault: true, sortValue: (v) => v.requestCount, render: (v) => v.requestCount },
  { key: "status", label: "Latest Status", numeric: false, byDefault: false, sortValue: (v) => v.latest.status, render: (v) => humanize(v.latest.status) },
  { key: "closed", label: "Closed", numeric: true, byDefault: false, sortValue: (v) => time(v.latest.closedAt), render: (v) => (v.latest.closedAt ? date(v.latest.closedAt) : dash) },
];
const COLUMN_KEYS = COLUMNS.map((c) => c.key);
const SORT_KEYS = ["name", ...COLUMN_KEYS];

export interface ViewState {
  filter: Filter;
  sort: string;
  dir: "asc" | "desc";
  columns: string[];
  query: string;
}

export const DEFAULT_VIEW: ViewState = { filter: "all", sort: "name", dir: "asc", columns: COLUMNS.filter((c) => c.byDefault).map((c) => c.key), query: "" };

/** Drops anything the page no longer knows, so an old saved view or link can't break the table. */
export function cleanView(input: Partial<Record<keyof ViewState, unknown>>): ViewState {
  const filter = FILTER_KEYS.find((f) => f === input.filter) ?? DEFAULT_VIEW.filter;
  const sort = typeof input.sort === "string" && SORT_KEYS.includes(input.sort) ? input.sort : DEFAULT_VIEW.sort;
  const dir = input.dir === "desc" ? "desc" : "asc";
  const columns = Array.isArray(input.columns) ? COLUMN_KEYS.filter((k) => (input.columns as unknown[]).includes(k)) : DEFAULT_VIEW.columns;
  const query = typeof input.query === "string" ? input.query.slice(0, 100) : "";
  return { filter, sort, dir, columns, query };
}

export const sameView = (a: ViewState, b: ViewState) => JSON.stringify(cleanView(a)) === JSON.stringify(cleanView(b));

const matchesFilter = (v: VendorRow, f: Filter) =>
  f === "all" ? true : f === "attention" ? v.standing === "DUE_SOON" || v.standing === "OVERDUE" : ["CURRENT", "DUE_SOON", "OVERDUE"].includes(v.standing);

export const needsAttention = (v: VendorRow) => matchesFilter(v, "attention");

const matchesQuery = (v: VendorRow, q: string) => {
  const needle = q.trim().toLowerCase();
  return !needle || [v.name, v.domain ?? "", v.latest.reference].some((s) => s.toLowerCase().includes(needle));
};

/** Filters, searches and sorts; empty values always sort last. */
export function visibleRows(rows: VendorRow[], view: ViewState): VendorRow[] {
  const column = COLUMNS.find((c) => c.key === view.sort);
  const value = (v: VendorRow) => (column ? column.sortValue(v) : v.name.toLowerCase());
  const sign = view.dir === "asc" ? 1 : -1;
  return rows
    .filter((v) => matchesFilter(v, view.filter) && matchesQuery(v, view.query))
    .sort((a, b) => {
      const x = value(a);
      const y = value(b);
      if (x === y) return a.name.localeCompare(b.name);
      if (x === null) return 1;
      if (y === null) return -1;
      return (x < y ? -1 : 1) * sign;
    });
}

const PARAM = { filter: "show", sort: "sort", dir: "dir", columns: "cols", query: "q", view: "view" } as const;

/** Table state mirrored into the query string, so refresh, back and shared links keep it. */
export function useVendorView(): { view: ViewState; viewId: string | null; setView: (view: ViewState, viewId: string | null) => void } {
  const [view, setViewState] = useState<ViewState>(DEFAULT_VIEW);
  const [viewId, setViewId] = useState<string | null>(null);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const cols = p.get(PARAM.columns);
    setViewState(cleanView({ filter: p.get(PARAM.filter), sort: p.get(PARAM.sort), dir: p.get(PARAM.dir), columns: cols === null ? undefined : cols.split(",").filter(Boolean), query: p.get(PARAM.query) ?? "" }));
    setViewId(p.get(PARAM.view));
  }, []);

  const setView = useCallback((next: ViewState, nextId: string | null) => {
    setViewState(next);
    setViewId(nextId);
    const url = new URL(window.location.href);
    const put = (key: string, value: string, fallback: string) => (value === fallback ? url.searchParams.delete(key) : url.searchParams.set(key, value));
    put(PARAM.filter, next.filter, DEFAULT_VIEW.filter);
    put(PARAM.sort, next.sort, DEFAULT_VIEW.sort);
    put(PARAM.dir, next.dir, DEFAULT_VIEW.dir);
    put(PARAM.columns, next.columns.join(","), DEFAULT_VIEW.columns.join(","));
    put(PARAM.query, next.query, "");
    put(PARAM.view, nextId ?? "", "");
    window.history.replaceState(window.history.state, "", url);
  }, []);

  return { view, viewId, setView };
}

export interface SavedView { id: string; name: string; state: ViewState }

export function ColumnsModal({ columns, onChange, onClose }: { columns: string[]; onChange: (columns: string[]) => void; onClose: () => void }) {
  const toggle = (key: string) => onChange(columns.includes(key) ? columns.filter((k) => k !== key) : COLUMNS.map((c) => c.key).filter((k) => k === key || columns.includes(k)));
  return (
    <Modal
      title="Columns"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn quiet" onClick={() => onChange(DEFAULT_VIEW.columns)}>
            Reset
          </button>
          <button type="button" className="btn primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="chips" role="group" aria-label="Visible columns">
        {COLUMNS.map((c) => (
          <Chip key={c.key} type="checkbox" name="columns" checked={columns.includes(c.key)} onChange={() => toggle(c.key)}>
            {c.label}
          </Chip>
        ))}
      </div>
    </Modal>
  );
}

export function SaveViewModal({ active, dirty, busy, onCreate, onUpdate, onDelete, onClose }: {
  active: SavedView | null;
  dirty: boolean;
  busy: boolean;
  onCreate: (name: string) => void;
  onUpdate: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  return (
    <Modal
      title={active ? active.name : "Save View"}
      onClose={onClose}
      footer={
        <button type="button" className="btn primary" disabled={busy || !name.trim()} title={name.trim() ? undefined : "Name the view first"} onClick={() => onCreate(name.trim())}>
          Save As New
        </button>
      }
    >
      <div className="field">
        <label htmlFor="view-name">Name</label>
        <input id="view-name" type="text" maxLength={40} placeholder="Due This Quarter" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </div>
      {active && (
        <div className="spread">
          <button type="button" className="btn" disabled={busy || !dirty} title={dirty ? undefined : "No changes to save"} onClick={onUpdate}>
            Update {active.name}
          </button>
          {confirmDelete ? (
            <button type="button" className="btn danger" disabled={busy} onClick={onDelete}>
              Confirm Delete
            </button>
          ) : (
            <button type="button" className="btn quiet danger" onClick={() => setConfirmDelete(true)}>
              Delete View
            </button>
          )}
        </div>
      )}
    </Modal>
  );
}
