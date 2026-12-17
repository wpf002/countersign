"use client";

import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { IntegrationsPanel, type IntegrationRow } from "../../components/integrations-panel";
import { Skeleton, Switch, useToast } from "../../components/primitives";
import { useRequireLogin } from "../../components/session";
import { Icon } from "../../components/icons";

interface Organization { slug: string; name: string; emailDomains: string[]; fastLaneSampleRate: number | null; shareBenchmarks: boolean; sigLiteMapped: number }
interface MappingResult { controls: number; questions: number; unknown: string[] }

const PERCENT = 100;

function OrganizationForm({ org, onSaved }: { org: Organization; onSaved: (org: Organization) => void }) {
  const toast = useToast();
  const [name, setName] = useState(org.name);
  const [domains, setDomains] = useState(org.emailDomains.join(", "));
  const [sample, setSample] = useState(org.fastLaneSampleRate == null ? "" : String(Math.round(org.fastLaneSampleRate * PERCENT)));
  const [share, setShare] = useState(org.shareBenchmarks);
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const emailDomains = domains.split(/[\s,]+/).filter(Boolean);
      const fastLaneSampleRate = sample.trim() === "" ? null : Number(sample) / PERCENT;
      onSaved(await api<Organization>("/tenant", { method: "PUT", json: { name, emailDomains, fastLaneSampleRate, shareBenchmarks: share } }));
      toast("Organization saved");
    } catch (err) {
      toast((err as Error).message, true);
    }
    setBusy(false);
  };
  return (
    <section className="card">
      <div className="card-head">
        <h2>Organization</h2>
        <span className="mono muted small">{org.slug}</span>
      </div>
      <form className="card-pad stack" onSubmit={save}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="org-name">Name</label>
            <input id="org-name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="org-domains">
              Email Domains <span className="hint">New sign-ins join as requesters</span>
            </label>
            <input id="org-domains" placeholder="acme.com, acme.co.uk" value={domains} onChange={(e) => setDomains(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="org-sample">
              Fast Lane Sample <span className="hint">% sent for second review; blank uses the default</span>
            </label>
            <input id="org-sample" type="number" min={0} max={PERCENT} step={1} inputMode="numeric" placeholder="10" value={sample} onChange={(e) => setSample(e.target.value)} />
          </div>
          <div className="field">
            <span className="label">Peer Benchmarks</span>
            <Switch checked={share} onChange={setShare}>
              Share Anonymously
            </Switch>
          </div>
        </div>
        <div>
          <button className="btn primary" disabled={busy}>
            Save
          </button>
        </div>
      </form>
    </section>
  );
}

function SigLiteMapping({ mapped, onSaved }: { mapped: number; onSaved: (controls: number) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const upload = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await api<MappingResult>("/tenant/sig-mapping", { method: "PUT", body: fd });
      onSaved(res.controls);
      toast(`${res.questions} questions mapped to ${res.controls} controls${res.unknown.length ? `. Unknown: ${res.unknown.join(", ")}` : ""}`);
    } catch (err) {
      toast((err as Error).message, true);
    }
    input.value = "";
    setBusy(false);
  };
  return (
    <section className="card">
      <div className="card-head">
        <h2>SIG Lite Mapping</h2>
        <span className="row" style={{ gap: 12 }}>
          <span className="muted small tnum">{mapped ? `${mapped} Controls Mapped` : "Not Set"}</span>
          <label className={`btn ${busy ? "disabled" : ""}`} title="CSV: SIG question number, control ID">
            <Icon name="upload" />
            Upload Mapping
            <input type="file" accept=".csv,text/csv" className="sr-only" disabled={busy} onChange={(e) => upload(e.currentTarget)} />
          </label>
        </span>
      </div>
    </section>
  );
}

export default function SettingsPage() {
  const me = useRequireLogin();
  const toast = useToast();
  const [org, setOrg] = useState<Organization | null>(null);
  const [integrations, setIntegrations] = useState<IntegrationRow[] | null>(null);
  const admin = me?.role === "ADMIN";
  useEffect(() => {
    if (!admin) return;
    api<Organization>("/tenant").then(setOrg, (e: Error) => toast(e.message, true));
    api<IntegrationRow[]>("/tenant/integrations").then(setIntegrations, (e: Error) => toast(e.message, true));
  }, [admin, toast]);
  if (!me) return null;
  if (!admin)
    return (
      <main className="page">
        <h1>Settings</h1>
        <p className="muted">Admins only.</p>
      </main>
    );
  return (
    <main className="page">
      <div className="page-head">
        <h1>Settings</h1>
      </div>
      {!org || !integrations ? (
        <div className="card">
          <Skeleton rows={6} />
        </div>
      ) : (
        <div className="stack" style={{ gap: 20 }}>
          <OrganizationForm org={org} onSaved={setOrg} />
          <IntegrationsPanel rows={integrations} onChange={setIntegrations} />
          <SigLiteMapping mapped={org.sigLiteMapped} onSaved={(controls) => setOrg({ ...org, sigLiteMapped: controls })} />
        </div>
      )}
    </main>
  );
}
