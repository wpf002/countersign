"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, evidence, humanize } from "@/lib/api";
import { TierBadge, useRequireLogin, useToast } from "../../ui";
import type { Tier } from "@/lib/types";

const DATA = [
  ["NONE", "None"],
  ["INTERNAL", "Internal docs"],
  ["CONFIDENTIAL", "Confidential business data"],
  ["PERSONAL", "Employee or contact personal data"],
  ["SENSITIVE_PERSONAL", "Sensitive personal data (health, SSN, financial)"],
  ["CUSTOMER", "Our customers' data"],
] as const;
const ACCESS = [
  ["NONE", "No access to our systems"],
  ["SSO_USER", "Our people log in with SSO"],
  ["API_INTEGRATION", "API or data integration"],
  ["PRODUCTION", "Access to production systems"],
  ["PRIVILEGED", "Admin or privileged access"],
] as const;

interface Preview {
  tier: Tier;
  reasons: { rule: string; text: string }[];
  reviews: { type: string; depth: string; slaHours: number }[];
  requiredEvidence: string[];
}

export default function NewRequest() {
  const me = useRequireLogin();
  const router = useRouter();
  const toast = useToast();
  const [f, setF] = useState({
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
  });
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
        .catch(() => {});
    }, 200);
    return () => clearTimeout(t);
  }, [f]);

  if (!me) return null;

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
        <div>
          <h1>New Vendor Request</h1>
          <p className="sub">Five minutes of honest answers here saves days of back-and-forth later.</p>
        </div>
      </div>
      <div className="grid-2">
        <form className="card card-pad stack" onSubmit={submit}>
          <div className="form-grid">
            <label className="field">
              Vendor
              <input type="text" required minLength={2} value={f.vendorName} onChange={(e) => set("vendorName", e.target.value)} placeholder="Company name" />
            </label>
            <label className="field">
              Website <span className="hint">Optional</span>
              <input type="text" value={f.vendorDomain} onChange={(e) => set("vendorDomain", e.target.value)} placeholder="vendor.com" />
            </label>
            <label className="field full">
              What are we buying?
              <input type="text" required minLength={3} value={f.serviceDescription} onChange={(e) => set("serviceDescription", e.target.value)} placeholder="e.g. Survey tool for employee engagement" />
            </label>
            <label className="field full">
              Why do we need it?
              <textarea required minLength={10} value={f.businessJustification} onChange={(e) => set("businessJustification", e.target.value)} placeholder="The problem it solves and what happens if we don't buy it" />
            </label>
            <label className="field">
              Type
              <select value={f.category} onChange={(e) => set("category", e.target.value)}>
                {["SAAS", "PROFESSIONAL_SERVICES", "HARDWARE", "OTHER"].map((c) => (
                  <option key={c} value={c}>
                    {c === "SAAS" ? "Software (SaaS)" : humanize(c)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Annual Spend (USD)
              <input type="number" min={0} step={500} value={f.annualSpendUsd} onChange={(e) => set("annualSpendUsd", Number(e.target.value))} />
            </label>
          </div>

          <div className="divider" />
          <div className="field">
            What data will they see?
            <div className="choices">
              {DATA.map(([v, label]) => {
                const on = f.dataTypes.includes(v);
                return (
                  <label key={v} className={`choice ${on ? "on" : ""}`}>
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => {
                        if (v === "NONE") return set("dataTypes", ["NONE"]);
                        const next = on ? f.dataTypes.filter((d) => d !== v) : [...f.dataTypes.filter((d) => d !== "NONE"), v];
                        set("dataTypes", next.length ? next : ["NONE"]);
                      }}
                    />
                    {label}
                  </label>
                );
              })}
            </div>
          </div>
          <div className="field">
            What access do they need?
            <div className="choices">
              {ACCESS.map(([v, label]) => (
                <label key={v} className={`choice ${f.access === v ? "on" : ""}`}>
                  <input type="radio" name="access" checked={f.access === v} onChange={() => set("access", v)} />
                  {label}
                </label>
              ))}
            </div>
          </div>
          <div className="field">
            If it went down for a day…
            <div className="choices">
              {[
                ["LOW", "Annoying"],
                ["MEDIUM", "Work slows down"],
                ["HIGH", "Customers or revenue hurt"],
              ].map(([v, label]) => (
                <label key={v} className={`choice ${f.criticality === v ? "on" : ""}`}>
                  <input type="radio" name="crit" checked={f.criticality === v} onChange={() => set("criticality", v)} />
                  {label}
                </label>
              ))}
            </div>
          </div>
          <div className="row" style={{ gap: 22 }}>
            <label className="toggle">
              <input type="checkbox" checked={f.usesVendorPaper} onChange={(e) => set("usesVendorPaper", e.target.checked)} />
              Vendor wants to use their contract
            </label>
            <label className="toggle">
              <input type="checkbox" checked={f.offshoreDataProcessing} onChange={(e) => set("offshoreDataProcessing", e.target.checked)} />
              Data processed outside the US
            </label>
          </div>
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button className="btn primary" disabled={busy}>
              {busy ? "Submitting…" : "Submit Request"}
            </button>
          </div>
        </form>

        <aside className="card" style={{ position: "sticky", top: 76 }}>
          <div className="card-head">
            <h2>Review Path</h2>
            {preview && <TierBadge tier={preview.tier} />}
          </div>
          {preview && (
            <div className="card-pad stack">
              <div>
                <h3>Reviews</h3>
                <div className="stack" style={{ gap: 6, marginTop: 8 }}>
                  {preview.reviews.map((r) => (
                    <div key={r.type} className="spread small">
                      <span>
                        {humanize(r.type)} {r.depth === "LIGHT" && <span className="muted">(light)</span>}
                      </span>
                      <span className="muted">{r.slaHours}h SLA</span>
                    </div>
                  ))}
                </div>
                <p className="muted small" style={{ marginTop: 8 }}>
                  Reviews run in parallel. Executive goes last.
                </p>
              </div>
              <div>
                <h3>Why This Tier</h3>
                <ul className="small" style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                  {preview.reasons.map((r) => (
                    <li key={r.rule + r.text}>
                      <span className="mono muted">{r.rule}</span> {r.text}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h3>Vendor Will Need To Send</h3>
                <p className="small" style={{ marginTop: 6 }}>
                  {preview.requiredEvidence.length ? preview.requiredEvidence.map(evidence).join(", ") : "Nothing. Our paper, no data, no access."}
                </p>
              </div>
            </div>
          )}
        </aside>
      </div>
    </main>
  );
}
