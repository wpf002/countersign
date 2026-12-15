"use client";

import { useState } from "react";
import { Chip, Modal } from "./primitives";
import { COLUMNS, DEFAULT_VIEW, type ViewState } from "./vendor-table";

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
