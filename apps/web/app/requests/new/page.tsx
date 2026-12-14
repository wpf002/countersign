"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, evidence, humanize } from "@/lib/api";
import type { Tier } from "@/lib/types";
import { Icon } from "@/components/icons";
import { Chip, Switch, tierClass, useToast } from "@/components/primitives";
import { useRequireLogin } from "@/components/session";

const DATA = [
  ["NONE", "None"],
  ["INTERNAL", "Internal Docs"],
  ["CONFIDENTIAL", "Confidential Business Data"],
  ["PERSONAL", "Employee Or Contact Data"],
  ["SENSITIVE_PERSONAL", "Health, SSN Or Financial"],
  ["CUSTOMER", "Our Customers' Data"],
] as const;
const ACCESS = [
  ["NONE", "None", "No access to our systems"],
  ["SSO_USER", "SSO Users", "Our people log in"],
  ["API_INTEGRATION", "Integration", "API or data sync"],
  ["PRODUCTION", "Production", "Touches prod systems"],
  ["PRIVILEGED", "Privileged", "Admin access"],
] as const;
const IMPACT = [
  ["LOW", "Annoying"],
  ["MEDIUM", "Work Slows"],
  ["HIGH", "Customers Or Revenue Hurt"],
] as const;
const CATEGORIES = [
  ["SAAS", "Software (SaaS)"],
  ["PROFESSIONAL_SERVICES", "Professional Services"],
  ["HARDWARE", "Hardware"],
  ["OTHER", "Other"],
] as const;
const PREVIEW_DEBOUNCE_MS = 200;

interface Preview {
  tier: Tier;
  reasons: { rule: string; text: string }[];
  reviews: { type: string; depth: string; slaHours: number }[];
  requiredEvidence: string[];
}

const initial = {
  vendorName: "",
  vendorDomain: "",
  serviceDescription: "",
  businessJustification: "",
  category: "SAAS",
  annualSpendUsd: 12000,
  dataTypes: ["INTERNAL"] as string[],
  access: "SSO_USER",
  criticality: "LOW",
  usesVendorPaper: false,
  offshoreDataProcessing: false,
};

export default function NewRequest() {
  const me = useRequireLogin();
  const router = useRouter();
  const toast = useToast();
  const [f, setF] = useState(initial);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));

  useEffect(() => {
    const t = setTimeout(() => {
      api<Preview>("/triage/preview", {
        method: "POST",
        json: { ...f, vendorName: f.vendorName || "Preview", serviceDescription: f.serviceDescription || "Preview", businessJustification: f.businessJustification || "Preview only." },
      })
        .then(setPreview)
        .catch((e: Error) => toast(`Preview unavailable: ${e.message}`, true));
    }, PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [f, toast]);

  if (!me) return null;

  const toggleData = (v: string) => {
    if (v === "NONE") return set("dataTypes", ["NONE"]);
    const on = f.dataTypes.includes(v);
    const next = on ? f.dataTypes.filter((d) => d !== v) : [...f.dataTypes.filter((d) => d !== "NONE"), v];
    set("dataTypes", next.length ? next : ["NONE"]);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<{ id: string }>("/requests", { method: "POST", json: f });
      router.push(`/requests/${r.id}`);
    } catch (err) {
      toast((err as Error).message, true);
      setBusy(false);
    }
  };

  return (
    <main className="page">
      <div className="page-head">
        <h1>New Request</h1>
      </div>
      <div className="workbench">
        <form className="card" onSubmit={submit}>
          <Section n={1} title="Vendor">
            <div className="form-grid">
              <div className="field">
                <label htmlFor="vendor">Vendor Name</label>
                <input id="vendor" type="text" required minLength={2} value={f.vendorName} onChange={(e) => set("vendorName", e.target.value)} placeholder="e.g. Brightline HR" autoComplete="organization" />
              </div>
              <div className="field">
                <label htmlFor="domain">
                  Website <span className="hint">Optional</span>
                </label>
                <input id="domain" type="text" value={f.vendorDomain} onChange={(e) => set("vendorDomain", e.target.value)} placeholder="e.g. brightline.io" />
              </div>
              <div className="field full">
                <label htmlFor="service">What We're Buying</label>
                <input id="service" type="text" required minLength={3} value={f.serviceDescription} onChange={(e) => set("serviceDescription", e.target.value)} placeholder="e.g. Performance review cycles for 400 employees" />
              </div>
              <div className="field full">
                <label htmlFor="why">Why We Need It</label>
                <textarea id="why" required minLength={10} value={f.businessJustification} onChange={(e) => set("businessJustification", e.target.value)} placeholder="e.g. Reviews run in spreadsheets today and miss deadlines" />
              </div>
              <div className="field">
                <label htmlFor="category">Type</label>
                <select id="category" value={f.category} onChange={(e) => set("category", e.target.value)}>
                  {CATEGORIES.map(([v, label]) => (
                    <option key={v} value={v}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="spend">Annual Spend</label>
                <div className="prefix-input">
                  <span aria-hidden="true">$</span>
                  <input id="spend" type="number" min={0} step={500} value={f.annualSpendUsd} onChange={(e) => set("annualSpendUsd", Number(e.target.value))} />
                </div>
              </div>
            </div>
          </Section>
          <Section n={2} title="Data">
            <fieldset className="field" style={{ border: 0, margin: 0, padding: 0 }}>
              <legend className="label" style={{ marginBottom: 8 }}>
                What They'll See
              </legend>
              <div className="chips">
                {DATA.map(([v, label]) => (
                  <Chip key={v} type="checkbox" name="data" checked={f.dataTypes.includes(v)} onChange={() => toggleData(v)}>
                    {label}
                  </Chip>
                ))}
              </div>
            </fieldset>
            <div className="stack-sm" style={{ marginTop: 16 }}>
              <Switch checked={f.offshoreDataProcessing} onChange={(v) => set("offshoreDataProcessing", v)}>
                Processed Outside The US
              </Switch>
            </div>
          </Section>
          <Section n={3} title="Access And Impact">
            <fieldset className="field" style={{ border: 0, margin: 0, padding: 0 }}>
              <legend className="label" style={{ marginBottom: 8 }}>
                Access
              </legend>
              <div className="chips">
                {ACCESS.map(([v, label, sub]) => (
                  <label key={v} className={`chip stack-chip ${f.access === v ? "on" : ""}`}>
                    <input type="radio" name="access" checked={f.access === v} onChange={() => set("access", v)} />
                    {label}
                    <span className="sub">{sub}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset className="field" style={{ border: 0, margin: "20px 0 0", padding: 0 }}>
              <legend className="label" style={{ marginBottom: 8 }}>
                A Day Of Downtime Is
              </legend>
              <div className="chips">
                {IMPACT.map(([v, label]) => (
                  <Chip key={v} type="radio" name="impact" checked={f.criticality === v} onChange={() => set("criticality", v)}>
                    {label}
                  </Chip>
                ))}
              </div>
            </fieldset>
            <div style={{ marginTop: 16 }}>
              <Switch checked={f.usesVendorPaper} onChange={(v) => set("usesVendorPaper", v)}>
                Vendor's Contract, Not Ours
              </Switch>
            </div>
          </Section>
          <div className="card-foot">
            <button className="btn primary lg" disabled={busy} aria-busy={busy}>
              {busy ? "Submitting…" : "Submit Request"}
              {!busy && <Icon name="arrow" />}
            </button>
          </div>
        </form>

        <aside className="rail" aria-live="polite">
          <section className="card">
            <div className="card-head">
              <h2 style={{ fontSize: 18 }}>Review Path</h2>
            </div>
            {preview ? (
              <div className="card-pad stack">
                <div key={preview.tier} className={`stamp ${tierClass(preview.tier)}`}>
                  <span className={`tier ${tierClass(preview.tier)}`} aria-hidden="true">
                    <i>
                      <b />
                      <b />
                      <b />
                    </i>
                  </span>
                  {humanize(preview.tier)}
                </div>
                <div className="stack-sm">
                  <h3>Reviews</h3>
                  {preview.reviews.map((r) => (
                    <div key={r.type} className="spread small">
                      <span>
                        {humanize(r.type)}
                        {r.depth === "LIGHT" && <span className="muted"> · Light</span>}
                      </span>
                      <span className="muted tnum">{r.slaHours}h</span>
                    </div>
                  ))}
                </div>
                <div className="stack-sm">
                  <h3>Why</h3>
                  <ul className="checklist" style={{ padding: 0 }}>
                    {preview.reasons.map((r) => (
                      <li key={r.rule + r.text}>
                        <span className="pending">
                          <Icon name="chevron" size={14} />
                        </span>
                        <span>{r.text}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="stack-sm">
                  <h3>Vendor Sends</h3>
                  <p className="small">{preview.requiredEvidence.length ? preview.requiredEvidence.map(evidence).join(", ") : "Nothing"}</p>
                </div>
              </div>
            ) : (
              <div className="card-pad">
                <div className="skeleton" style={{ height: 120 }} />
              </div>
            )}
          </section>
        </aside>
      </div>
    </main>
  );
}

function Section({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="form-section">
      <div className="lead">
        <span className="step-num">{n}</span>
        <h2>{title}</h2>
      </div>
      <div>{children}</div>
    </div>
  );
}
