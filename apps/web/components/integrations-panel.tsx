"use client";

import { useState } from "react";
import { api, when } from "../lib/api";
import { useToast } from "./primitives";

export type IntegrationKind = "SLACK" | "TICKET_WEBHOOK" | "SERVICENOW" | "ZIP";
export interface IntegrationRow { kind: IntegrationKind; configured: boolean; settings: Record<string, string> | null; lastSyncAt: string | null; lastError: string | null; updatedBy: string | null }

interface FieldDef { key: string; label: string; type?: "url" | "password"; placeholder?: string }
const FORMS: Record<IntegrationKind, { title: string; fields: FieldDef[]; secret: FieldDef }> = {
  SLACK: { title: "Slack", fields: [], secret: { key: "secret", label: "Webhook URL", type: "password", placeholder: "https://hooks.slack.com/services/…" } },
  TICKET_WEBHOOK: { title: "Ticket Webhook", fields: [{ key: "url", label: "URL", type: "url", placeholder: "https://tickets.acme.com/hooks/vendor" }], secret: { key: "secret", label: "Bearer Token", type: "password" } },
  SERVICENOW: {
    title: "ServiceNow",
    fields: [
      { key: "url", label: "Instance URL", type: "url", placeholder: "https://acme.service-now.com" },
      { key: "user", label: "User" },
      { key: "table", label: "Table", placeholder: "sc_task" },
    ],
    secret: { key: "secret", label: "Password", type: "password" },
  },
  ZIP: { title: "Zip", fields: [], secret: { key: "secret", label: "API Key", type: "password" } },
};

function status(row: IntegrationRow) {
  if (!row.configured) return <span className="badge b-ghost">Not Connected</span>;
  if (row.lastError) return <span className="badge b-risk" title={row.lastError}>Error</span>;
  return <span className="badge b-ok">{row.lastSyncAt ? `Synced ${when(row.lastSyncAt)}` : "Connected"}</span>;
}

function IntegrationForm({ row, onSaved, onClose }: { row: IntegrationRow; onSaved: (row: IntegrationRow) => void; onClose: () => void }) {
  const toast = useToast();
  const form = FORMS[row.kind];
  const [values, setValues] = useState<Record<string, string>>({ table: "sc_task", ...(row.settings ?? {}), secret: "" });
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const settings = Object.fromEntries(form.fields.map((f) => [f.key, values[f.key] ?? ""]));
      onSaved(await api<IntegrationRow>(`/tenant/integrations/${row.kind}`, { method: "PUT", json: { settings, secret: values.secret || undefined } }));
      toast(`${form.title} saved`);
      onClose();
    } catch (err) {
      toast((err as Error).message, true);
    }
    setBusy(false);
  };
  const field = (f: FieldDef, required: boolean) => (
    <div className="field" key={f.key}>
      <label htmlFor={`${row.kind}-${f.key}`}>{f.label}</label>
      <input id={`${row.kind}-${f.key}`} type={f.type ?? "text"} required={required} autoComplete="off" placeholder={f.key === "secret" && row.configured ? "Saved. Leave blank to keep." : f.placeholder} value={values[f.key] ?? ""} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
    </div>
  );
  return (
    <form className="card-pad stack integration-form" onSubmit={save}>
      <div className="form-grid">
        {form.fields.map((f) => field(f, true))}
        {field(form.secret, !row.configured && row.kind !== "TICKET_WEBHOOK")}
      </div>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn primary" disabled={busy}>
          Save
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function IntegrationsPanel({ rows, onChange }: { rows: IntegrationRow[]; onChange: (rows: IntegrationRow[]) => void }) {
  const toast = useToast();
  const [open, setOpen] = useState<IntegrationKind | null>(null);
  const replace = (row: IntegrationRow) => onChange(rows.map((r) => (r.kind === row.kind ? row : r)));
  const disconnect = async (row: IntegrationRow) => {
    if (!window.confirm(`Disconnect ${FORMS[row.kind].title}? Its stored credentials are deleted.`)) return;
    try {
      await api(`/tenant/integrations/${row.kind}`, { method: "DELETE" });
      replace({ ...row, configured: false, settings: null, lastSyncAt: null, lastError: null, updatedBy: null });
      toast(`${FORMS[row.kind].title} disconnected`);
    } catch (err) {
      toast((err as Error).message, true);
    }
  };
  return (
    <section className="card">
      <div className="card-head">
        <h2>Integrations</h2>
      </div>
      <ul className="integration-list">
        {rows.map((row) => (
          <li key={row.kind}>
            <div className="spread card-pad">
              <span className="stack-sm">
                <span className="strong">{FORMS[row.kind].title}</span>
                {row.updatedBy && <span className="muted small">{row.updatedBy}</span>}
              </span>
              <span className="row" style={{ gap: 8 }}>
                {status(row)}
                {row.configured && open !== row.kind && (
                  <button className="btn danger" onClick={() => disconnect(row)}>
                    Disconnect
                  </button>
                )}
                {open !== row.kind && (
                  <button className="btn" onClick={() => setOpen(row.kind)}>
                    {row.configured ? "Edit" : "Connect"}
                  </button>
                )}
              </span>
            </div>
            {open === row.kind && <IntegrationForm row={row} onSaved={replace} onClose={() => setOpen(null)} />}
          </li>
        ))}
      </ul>
    </section>
  );
}
