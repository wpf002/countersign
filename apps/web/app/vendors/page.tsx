"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import type { Me, VendorRow } from "@/lib/types";
import { Icon } from "@/components/icons";
import { Empty, Monogram, Skeleton, useToast } from "@/components/primitives";
import { useRequireLogin } from "@/components/session";
import { COLUMNS, FILTERS, cleanView, needsAttention, sameView, useVendorView, visibleRows, type ViewState } from "@/components/vendor-table";
import { ColumnsModal, SaveViewModal, type SavedView } from "@/components/vendor-views";

const LIFECYCLE_ROLES = ["PROCUREMENT", "ADMIN"];
type Dialog = "columns" | "save" | null;

function useSavedViews(enabled: boolean) {
  const toast = useToast();
  const [saved, setSaved] = useState<SavedView[]>([]);
  const [busy, setBusy] = useState(false);
  const reload = useCallback(async () => {
    const rows = await api<SavedView[]>("/views?page=vendors");
    setSaved(rows.map((v) => ({ ...v, state: cleanView(v.state) })));
  }, []);
  useEffect(() => {
    if (enabled) reload().catch((e: Error) => toast(e.message, true));
  }, [enabled, reload, toast]);
  const mutate = async <T,>(task: () => Promise<T>, done: string): Promise<T | null> => {
    setBusy(true);
    try {
      const result = await task();
      await reload();
      toast(done);
      return result;
    } catch (e) {
      toast((e as Error).message, true);
      return null;
    } finally {
      setBusy(false);
    }
  };
  return {
    saved,
    busy,
    create: (name: string, state: ViewState) => mutate(() => api<SavedView>("/views", { method: "POST", json: { page: "vendors", name, state } }), `Saved ${name}`),
    update: (v: SavedView, state: ViewState) => mutate(() => api(`/views/${v.id}`, { method: "PUT", json: { state } }), `Updated ${v.name}`),
    remove: (v: SavedView) => mutate(() => api(`/views/${v.id}`, { method: "DELETE" }), `Deleted ${v.name}`),
  };
}

export default function Vendors() {
  const me = useRequireLogin();
  const [rows, setRows] = useState<VendorRow[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [dialog, setDialog] = useState<Dialog>(null);
  const { view, viewId, setView } = useVendorView();
  const views = useSavedViews(Boolean(me));
  useEffect(() => {
    if (!me) return;
    api<VendorRow[]>("/vendors")
      .then(setRows)
      .catch((e: Error) => {
        setLoadError(e.message);
        setRows([]);
      });
  }, [me]);
  const shown = useMemo(() => visibleRows(rows ?? [], view), [rows, view]);
  if (!me) return null;

  const active = views.saved.find((v) => v.id === viewId) ?? null;
  const dirty = active ? !sameView(active.state, view) : false;
  const attention = (rows ?? []).filter(needsAttention).length;
  const change = (patch: Partial<ViewState>) => setView({ ...view, ...patch }, viewId);
  const sortBy = (key: string) => change({ sort: key, dir: view.sort === key && view.dir === "asc" ? "desc" : "asc" });

  return (
    <main className="page">
      <div className="page-head">
        <h1>Vendors</h1>
        <div className="btn-group">
          <button type="button" className="btn" onClick={() => setDialog("columns")}>
            Columns
          </button>
          <button type="button" className="btn" onClick={() => setDialog("save")}>
            {dirty ? "Save Changes" : "Save View"}
          </button>
          <a href="/api/vendors/export" className="btn" download>
            <Icon name="download" />
            Export CSV
          </a>
        </div>
      </div>
      <section className="card">
        <ViewBar view={view} saved={views.saved} active={active} dirty={dirty} attention={attention} shown={shown.length} setView={setView} onQuery={(query) => change({ query })} />
        {rows === null ? (
          <Skeleton />
        ) : shown.length === 0 ? (
          <NoVendors view={view} error={loadError} onClear={() => change({ query: "" })} />
        ) : (
          <VendorTable rows={shown} me={me} view={view} onSort={sortBy} />
        )}
      </section>
      {dialog === "columns" && <ColumnsModal columns={view.columns} onChange={(next) => change({ columns: next })} onClose={() => setDialog(null)} />}
      {dialog === "save" && (
        <SaveViewModal
          active={active}
          dirty={dirty}
          busy={views.busy}
          onClose={() => setDialog(null)}
          onCreate={async (name) => {
            const created = await views.create(name, view);
            if (!created) return;
            setView(view, created.id);
            setDialog(null);
          }}
          onUpdate={async () => {
            if (active && (await views.update(active, view))) setDialog(null);
          }}
          onDelete={async () => {
            if (!active || !(await views.remove(active))) return;
            setView(view, null);
            setDialog(null);
          }}
        />
      )}
    </main>
  );
}

function NoVendors({ view, error, onClear }: { view: ViewState; error: string; onClear: () => void }) {
  return (
    <Empty icon="building" title={error || (view.query ? "No Matches" : view.filter === "attention" ? "Nothing Due" : "No Vendors Yet")}>
      {view.query ? (
        <button type="button" className="btn" onClick={onClear}>
          Clear Search
        </button>
      ) : (
        <Link href="/requests/new" className="btn primary">
          New Request
        </Link>
      )}
    </Empty>
  );
}

function ViewBar({ view, saved, active, dirty, attention, shown, setView, onQuery }: {
  view: ViewState;
  saved: SavedView[];
  active: SavedView | null;
  dirty: boolean;
  attention: number;
  shown: number;
  setView: (view: ViewState, viewId: string | null) => void;
  onQuery: (query: string) => void;
}) {
  return (
    <div className="card-head">
      <div className="filters" role="group" aria-label="Views">
        {FILTERS.map(([f, label]) => (
          <button key={f} aria-pressed={!active && view.filter === f} onClick={() => setView({ ...view, filter: f }, null)}>
            {label}
            {f === "attention" && attention > 0 && <span className="muted tnum"> {attention}</span>}
          </button>
        ))}
        {saved.map((v) => (
          <button key={v.id} aria-pressed={active?.id === v.id} onClick={() => setView(v.state, v.id)}>
            {v.name}
            {active?.id === v.id && dirty && <span className="muted"> Edited</span>}
          </button>
        ))}
      </div>
      <div className="row">
        <label htmlFor="vendor-search" className="sr-only">
          Search Vendors
        </label>
        <input id="vendor-search" type="search" className="table-search" placeholder="Search" value={view.query} onChange={(e) => onQuery(e.target.value)} />
        <span className="muted small tnum">{shown} Shown</span>
      </div>
    </div>
  );
}

function VendorTable({ rows, me, view, onSort }: { rows: VendorRow[]; me: Me; view: ViewState; onSort: (key: string) => void }) {
  const columns = COLUMNS.filter((c) => view.columns.includes(c.key));
  const ariaSort = (key: string) => (view.sort === key ? (view.dir === "asc" ? "ascending" : "descending") : undefined);
  return (
    <div className="table-wrap">
      <table className="cards">
        <thead>
          <tr>
            <th aria-sort={ariaSort("name")}>
              <SortButton label="Vendor" active={view.sort === "name"} dir={view.dir} onClick={() => onSort("name")} />
            </th>
            {columns.map((c) => (
              <th key={c.key} className={c.numeric ? "num" : undefined} aria-sort={ariaSort(c.key)}>
                <SortButton label={c.label} active={view.sort === c.key} dir={view.dir} onClick={() => onSort(c.key)} />
              </th>
            ))}
            <th>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((v) => (
            <VendorRowView key={v.id} vendor={v} me={me} columns={columns} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SortButton({ label, active, dir, onClick }: { label: string; active: boolean; dir: "asc" | "desc"; onClick: () => void }) {
  return (
    <button type="button" className={`sort-btn${active ? " on" : ""}`} onClick={onClick}>
      {label}
      <span className="sort-mark" aria-hidden="true">
        {active ? (dir === "asc" ? "↑" : "↓") : "↕"}
      </span>
    </button>
  );
}

function VendorRowView({ vendor: v, me, columns }: { vendor: VendorRow; me: Me; columns: typeof COLUMNS }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const canReassess = LIFECYCLE_ROLES.includes(me.role) && v.standing !== "IN_REVIEW";
  const reassess = async () => {
    setBusy(true);
    try {
      const created = await api<{ id: string }>(`/vendors/${v.id}/reassess`, { method: "POST" });
      toast(`Reassessment opened for ${v.name}`);
      router.push(`/requests/${created.id}`);
    } catch (e) {
      toast((e as Error).message, true);
      setBusy(false);
    }
  };
  return (
    <tr className="rowlink">
      <td data-label="Vendor">
        <div className="vendor-cell">
          <Monogram name={v.name} />
          <div>
            <Link href={`/requests/${v.latest.id}`} className="cover name">
              {v.name}
            </Link>
            <div className="muted small">
              <span className="mono">{v.latest.reference}</span>
              {v.domain && ` · ${v.domain}`}
            </div>
          </div>
        </div>
      </td>
      {columns.map((c) => (
        <td key={c.key} data-label={c.label} className={c.numeric ? "num" : undefined}>
          {c.render(v)}
        </td>
      ))}
      <td className="num">
        {canReassess && (
          <button className="btn sm" onClick={reassess} disabled={busy} aria-busy={busy} aria-label={`Reassess ${v.name}`}>
            Reassess
          </button>
        )}
      </td>
    </tr>
  );
}
