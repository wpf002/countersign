"use client";

import { use, useCallback, useEffect, useState } from "react";
import { api, evidence, humanize, when } from "@/lib/api";
import { useToast } from "../../ui";

interface Portal {
  vendor: string;
  reference: string;
  status: string;
  email: string;
  requiredEvidence: { type: string; received: boolean }[];
  controls: { id: string; question: string }[];
  answers: { controlId: string; answer: string; comment: string | null }[];
  documents: { id: string; type: string; name: string; version: number; createdAt: string }[];
  questions: { id: string; topic: string; message: string; response: string | null; createdAt: string }[];
}

export default function VendorPortal({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const toast = useToast();
  const [p, setP] = useState<Portal | null>(null);
  const [err, setErr] = useState("");
  const [answers, setAnswers] = useState<Record<string, { answer: string; comment: string }>>({});
  const [type, setType] = useState("SOC2");
  const [expires, setExpires] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<Portal>(`/portal/${token}`)
      .then((d) => {
        setP(d);
        setAnswers(Object.fromEntries(d.answers.map((a) => [a.controlId, { answer: a.answer, comment: a.comment ?? "" }])));
        const firstMissing = d.requiredEvidence.find((e) => !e.received && e.type !== "QUESTIONNAIRE");
        if (firstMissing) setType(firstMissing.type);
      })
      .catch((e) => setErr(e.message));
  }, [token]);
  useEffect(load, [load]);

  if (err) return <main className="page" style={{ maxWidth: 720 }}><div className="banner bad">{err}</div></main>;
  if (!p) return <main className="page"><div className="empty">Loading…</div></main>;
  const closed = p.status !== "IN_REVIEW";
  const openQs = p.questions.filter((q) => !q.response);

  const saveAnswers = async () => {
    setBusy(true);
    try {
      await api(`/portal/${token}/answers`, { method: "PUT", json: { answers: Object.entries(answers).map(([controlId, v]) => ({ controlId, answer: v.answer, comment: v.comment || undefined })) } });
      toast("Answers saved");
      load();
    } catch (e) {
      toast((e as Error).message, true);
    }
    setBusy(false);
  };
  const upload = async () => {
    if (!file) return;
    setBusy(true);
    const fd = new FormData();
    fd.append("type", type);
    if (expires) fd.append("expiresAt", expires);
    fd.append("file", file);
    try {
      await api(`/portal/${token}/documents`, { method: "POST", body: fd });
      toast(`${file.name} uploaded`);
      setFile(null);
      load();
    } catch (e) {
      toast((e as Error).message, true);
    }
    setBusy(false);
  };

  return (
    <>
      <div className="portal-head">
        <div className="page">
          <div className="row" style={{ gap: 10, marginBottom: 10 }}>
            <span className="seal" aria-hidden>C</span>
            <span style={{ fontFamily: "var(--serif)", fontSize: 17 }}>Countersign</span>
          </div>
          <h1 style={{ color: "inherit" }}>{p.vendor} Review</h1>
          <p style={{ opacity: 0.75, marginTop: 6 }}>
            Reference <span className="mono">{p.reference}</span> · signed in as {p.email}. Everything here goes only to the buyer's review team.
          </p>
        </div>
      </div>
      <main className="page" style={{ maxWidth: 900 }}>
        {closed && <div className="banner ok">This review is {humanize(p.status).toLowerCase()}. Thanks.</div>}
        <div className="stack">
          {openQs.length > 0 && (
            <section className="card">
              <div className="card-head"><h2>Questions For You</h2><span className="badge b-warn">{openQs.length} Open</span></div>
              <div className="card-pad stack">
                {openQs.map((q) => (
                  <div key={q.id} className="stack" style={{ gap: 6 }}>
                    <div className="muted small">{humanize(q.topic)} team · {when(q.createdAt)}</div>
                    <p>{q.message}</p>
                    <textarea value={replies[q.id] ?? ""} onChange={(e) => setReplies({ ...replies, [q.id]: e.target.value })} placeholder="Reply, or upload the document below" />
                    <button className="btn sm" style={{ width: "fit-content" }} disabled={!replies[q.id]?.trim()} onClick={async () => {
                      try {
                        await api(`/portal/${token}/questions/${q.id}`, { method: "POST", json: { response: replies[q.id] } });
                        toast("Reply sent");
                        load();
                      } catch (e) {
                        toast((e as Error).message, true);
                      }
                    }}>Send Reply</button>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="card">
            <div className="card-head"><h2>Documents</h2><span className="muted small">{p.requiredEvidence.filter((e) => e.received).length} of {p.requiredEvidence.length} received</span></div>
            <div className="card-pad stack" style={{ gap: 10 }}>
              {p.requiredEvidence.map((e) => (
                <div key={e.type} className="row small" style={{ gap: 8 }}>
                  <span className={`check ${e.received ? "yes" : "no"}`}>{e.received ? "✓" : ""}</span>
                  {e.type === "SOC2" ? "SOC 2 Type II or ISO 27001 certificate" : e.type === "QUESTIONNAIRE" ? "Security questionnaire (below)" : evidence(e.type)}
                </div>
              ))}
              {p.documents.length > 0 && <div className="divider" />}
              {p.documents.map((d) => (
                <div key={d.id} className="small spread">
                  <span>{d.name} <span className="muted">· {evidence(d.type)} v{d.version}</span></span>
                  <span className="muted">{when(d.createdAt)}</span>
                </div>
              ))}
              {!closed && (
                <>
                  <div className="divider" />
                  <div className="form-grid">
                    <label className="field">Document Type
                      <select value={type} onChange={(e) => setType(e.target.value)}>
                        {["SOC2", "ISO27001", "PENTEST", "INSURANCE", "BCP", "DPA", "MSA", "OTHER"].map((t) => <option key={t} value={t}>{evidence(t)}</option>)}
                      </select>
                    </label>
                    <label className="field">Valid Until <span className="hint">For certificates and reports</span>
                      <input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
                    </label>
                  </div>
                  <input type="file" accept=".pdf,.docx,.txt,.md" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                  <button className="btn primary" style={{ width: "fit-content" }} disabled={!file || busy} onClick={upload}>Upload</button>
                </>
              )}
            </div>
          </section>

          <section className="card">
            <div className="card-head"><h2>Security Questionnaire</h2><span className="muted small">{p.controls.length} questions, sized to this engagement</span></div>
            {p.controls.map((c) => {
              const a = answers[c.id] ?? { answer: "", comment: "" };
              return (
                <div key={c.id} className="finding">
                  <div className="spread">
                    <span>{c.question}</span>
                    <span className="mono muted small hide-sm">{c.id}</span>
                  </div>
                  <div className="row">
                    {["YES", "PARTIAL", "NO", "NA"].map((v) => (
                      <label key={v} className={`choice ${a.answer === v ? "on" : ""}`}>
                        <input type="radio" disabled={closed} checked={a.answer === v} onChange={() => setAnswers({ ...answers, [c.id]: { ...a, answer: v } })} />
                        {v === "NA" ? "N/A" : humanize(v)}
                      </label>
                    ))}
                    {a.answer && a.answer !== "YES" && (
                      <input type="text" style={{ flex: 1, minWidth: 200 }} placeholder="Context (optional)" value={a.comment} onChange={(e) => setAnswers({ ...answers, [c.id]: { ...a, comment: e.target.value } })} />
                    )}
                  </div>
                </div>
              );
            })}
            {!closed && (
              <div className="card-pad row" style={{ justifyContent: "flex-end", borderTop: "1px solid var(--line)" }}>
                <span className="muted small">{Object.values(answers).filter((a) => a.answer).length} of {p.controls.length} answered</span>
                <button className="btn primary" disabled={busy || !Object.values(answers).some((a) => a.answer)} onClick={saveAnswers}>Save Answers</button>
              </div>
            )}
          </section>
        </div>
      </main>
    </>
  );
}
