"use client";

import { use, useCallback, useEffect, useState } from "react";
import { api, date, evidence, humanize, when } from "@/lib/api";
import { Icon, SealMark } from "@/components/icons";
import { Banner, Dropzone, Empty, FileRow, Progress, Skeleton, useToast } from "@/components/primitives";

interface Portal {
  vendor: string;
  reference: string;
  status: string;
  email: string;
  requiredEvidence: { type: string; received: boolean }[];
  controls: { id: string; question: string }[];
  answers: { controlId: string; answer: string; comment: string | null }[];
  documents: { id: string; type: string; name: string; version: number; createdAt: string }[];
  renewals: { type: string; expiresAt: string }[];
  sigLiteImport: boolean;
  questions: { id: string; topic: string; message: string; response: string | null; createdAt: string }[];
}

type Draft = Record<string, { answer: string; comment: string }>;
const ANSWERS = [
  ["YES", "Yes"],
  ["PARTIAL", "Partial"],
  ["NO", "No"],
  ["NA", "N/A"],
] as const;
const DOC_TYPES = ["SOC2", "BRIDGE_LETTER", "ISO27001", "PENTEST", "INSURANCE", "BCP", "DPA", "MSA", "OTHER"];
const evidenceLabel = (t: string) => (t === "SOC2" ? "SOC 2 Type II Or ISO 27001" : t === "QUESTIONNAIRE" ? "Security Questionnaire" : evidence(t));

export default function VendorPortal({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const toast = useToast();
  const [p, setP] = useState<Portal | null>(null);
  const [err, setErr] = useState("");
  const [answers, setAnswers] = useState<Draft>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<Portal>(`/portal/${token}`)
      .then((d) => {
        setP(d);
        setAnswers(Object.fromEntries(d.answers.map((a) => [a.controlId, { answer: a.answer, comment: a.comment ?? "" }])));
      })
      .catch((e: Error) => setErr(e.message));
  }, [token]);
  useEffect(load, [load]);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast(ok);
      load();
    } catch (e) {
      toast((e as Error).message, true);
    }
    setBusy(false);
  };

  if (err)
    return (
      <main className="page narrow">
        <Banner tone="bad">{err}. Ask your contact for a new link.</Banner>
      </main>
    );
  if (!p)
    return (
      <main className="page narrow">
        <div className="card">
          <Skeleton rows={6} />
        </div>
      </main>
    );

  const closed = p.status !== "IN_REVIEW";
  const openQs = p.questions.filter((q) => !q.response);
  const answered = Object.values(answers).filter((a) => a.answer).length;
  const received = p.requiredEvidence.filter((e) => e.received).length;
  const totalSteps = p.requiredEvidence.length;

  return (
    <>
      <header className="portal-top">
        <div className="page narrow stack" style={{ gap: 16 }}>
          <div className="spread">
            <span className="row" style={{ gap: 10 }}>
              <SealMark />
              <span style={{ fontFamily: "var(--display)", fontSize: 18 }}>Countersign</span>
            </span>
            <span className="muted small">{p.email}</span>
          </div>
          <div className="stack-sm">
            <span className="mono muted small">{p.reference}</span>
            <h1>{p.vendor} Review</h1>
          </div>
          <div className="stack-sm">
            <div className="spread small">
              <span className="strong">
                {received} of {totalSteps} Items Received
              </span>
              {openQs.length > 0 && <span className="badge b-wait">{openQs.length} Open Questions</span>}
            </div>
            <Progress value={received} max={totalSteps} label="Items received" />
          </div>
        </div>
      </header>
      <main className="page narrow">
        {closed && p.renewals.length === 0 && (
          <div style={{ marginBottom: 20 }}>
            <Banner tone="ok">This review is {humanize(p.status).toLowerCase()}. Thank you.</Banner>
          </div>
        )}
        {p.renewals.length > 0 && (
          <div style={{ marginBottom: 20 }}>
            <Banner tone="warn">
              Upload a current {p.renewals.map((r) => `${evidence(r.type)} (expires ${date(r.expiresAt)})`).join(", ")}.
            </Banner>
          </div>
        )}
        <div className="stack" style={{ gap: 20 }}>
          {openQs.length > 0 && <Questions qs={openQs} token={token} run={run} />}
          <Documents p={p} closed={closed} token={token} run={run} busy={busy} />
          <section className="card">
            <div className="card-head">
              <h2>Security Questionnaire</h2>
              <span className="row" style={{ gap: 12 }}>
                <span className="muted small tnum">
                  {answered} of {p.controls.length}
                </span>
                {!closed && p.controls.length > 0 && <QuestionnaireImports token={token} sigLite={p.sigLiteImport} onImport={(imported) => setAnswers((current) => ({ ...imported, ...Object.fromEntries(Object.entries(current).filter(([, v]) => v.answer)) }))} />}
              </span>
            </div>
            {p.controls.length === 0 ? (
              <Empty icon="check" title="Not Needed For This Review" />
            ) : (
              p.controls.map((c, i) => <QuestionRow key={c.id} n={i + 1} control={c} value={answers[c.id] ?? { answer: "", comment: "" }} disabled={closed} onChange={(v) => setAnswers({ ...answers, [c.id]: v })} />)
            )}
            {!closed && p.controls.length > 0 && (
              <div className="card-foot">
                <button
                  className="btn primary"
                  disabled={busy || answered === 0}
                  onClick={() =>
                    run(
                      () =>
                        api(`/portal/${token}/answers`, {
                          method: "PUT",
                          json: { answers: Object.entries(answers).filter(([, v]) => v.answer).map(([controlId, v]) => ({ controlId, answer: v.answer, comment: v.comment || undefined })) },
                        }),
                      "Answers saved",
                    )
                  }
                >
                  Save Answers
                </button>
              </div>
            )}
          </section>
        </div>
      </main>
    </>
  );
}

type Run = (fn: () => Promise<unknown>, ok: string) => Promise<void>;

function Questions({ qs, token, run }: { qs: Portal["questions"]; token: string; run: Run }) {
  const [replies, setReplies] = useState<Record<string, string>>({});
  return (
    <section className="card">
      <div className="card-head">
        <h2>Questions For You</h2>
        <span className="badge b-wait">{qs.length} Open</span>
      </div>
      {qs.map((q) => (
        <div key={q.id} className="card-pad stack-sm" style={{ borderBottom: "1px solid var(--border)" }}>
          <span className="muted small">
            {humanize(q.topic)} · {when(q.createdAt)}
          </span>
          <p className="strong">{q.message}</p>
          <label htmlFor={`reply-${q.id}`} className="sr-only">
            Reply
          </label>
          <textarea id={`reply-${q.id}`} value={replies[q.id] ?? ""} onChange={(e) => setReplies({ ...replies, [q.id]: e.target.value })} placeholder="Reply here, or upload the document below" />
          <button className="btn sm" style={{ alignSelf: "flex-start" }} disabled={!replies[q.id]?.trim()} onClick={() => run(() => api(`/portal/${token}/questions/${q.id}`, { method: "POST", json: { response: replies[q.id] } }), "Reply sent")}>
            <Icon name="send" />
            Send Reply
          </button>
        </div>
      ))}
    </section>
  );
}

function Documents({ p, closed, token, run, busy }: { p: Portal; closed: boolean; token: string; run: Run; busy: boolean }) {
  const types = closed ? p.renewals.map((r) => r.type) : DOC_TYPES;
  const [type, setType] = useState(p.renewals[0]?.type ?? p.requiredEvidence.find((e) => !e.received && e.type !== "QUESTIONNAIRE")?.type ?? "SOC2");
  const [expires, setExpires] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const upload = () => {
    if (!file) return;
    const fd = new FormData();
    fd.append("type", type);
    if (expires) fd.append("expiresAt", expires);
    fd.append("file", file);
    return run(async () => {
      await api(`/portal/${token}/documents`, { method: "POST", body: fd });
      setFile(null);
    }, `${file.name} uploaded`);
  };
  return (
    <section className="card">
      <div className="card-head">
        <h2>Documents</h2>
        {!closed && (
          <ImportButton<PackageImport>
            label="Import Trust Center"
            accept=".zip,application/zip"
            url={`/portal/${token}/package`}
            onResult={(res) => run(async () => undefined, `${res.added.length} added${res.skipped.length ? `, ${res.skipped.length} skipped: ${res.skipped.map((f) => f.name).join(", ")}` : ""}`)}
          />
        )}
      </div>
      <div className="card-pad stack">
        <ul className="checklist" style={{ padding: 0 }}>
          {p.requiredEvidence.map((e) => (
            <li key={e.type}>
              <span className={e.received ? "yes" : "pending"}>
                <Icon name={e.received ? "check" : "clock"} size={14} />
              </span>
              <span>{evidenceLabel(e.type)}</span>
            </li>
          ))}
        </ul>
        {p.documents.length > 0 && (
          <div>
            {p.documents.map((d) => (
              <FileRow key={d.id} name={d.name} meta={`${evidence(d.type)} v${d.version} · ${when(d.createdAt)}`} />
            ))}
          </div>
        )}
        {types.length > 0 && (
          <>
            <div className="divider" />
            <div className="form-grid">
              <div className="field">
                <label htmlFor="doc-type">Document Type</label>
                <select id="doc-type" value={type} onChange={(e) => setType(e.target.value)}>
                  {types.map((t) => (
                    <option key={t} value={t}>
                      {evidence(t)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="doc-exp">
                  Valid Until <span className="hint">Certificates and reports</span>
                </label>
                <input id="doc-exp" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
              </div>
            </div>
            <Dropzone file={file} onFile={setFile} />
            <button className="btn primary" style={{ alignSelf: "flex-end" }} disabled={!file || busy} onClick={upload}>
              <Icon name="upload" />
              Upload
            </button>
          </>
        )}
      </div>
    </section>
  );
}

/** Prefills unanswered questions from the vendor's completed CAIQ; answers already given are kept. */
interface QuestionnaireImport { answers: { controlId: string; answer: string; comment: string }[]; controlsFilled: number; controlsTotal: number }
interface PackageImport { added: { name: string; type: string }[]; skipped: { name: string; reason: string }[] }

/** A file picker styled as a button that posts the file and hands back the parsed response. */
function ImportButton<T>({ label, accept, url, onResult }: { label: string; accept: string; url: string; onResult: (result: T) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const pick = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      onResult(await api<T>(url, { method: "POST", body: fd }));
    } catch (e) {
      toast((e as Error).message, true);
    }
    input.value = "";
    setBusy(false);
  };
  return (
    <label className={`btn ${busy ? "disabled" : ""}`}>
      <Icon name="upload" />
      {label}
      <input type="file" accept={accept} className="sr-only" disabled={busy} onChange={(e) => pick(e.currentTarget)} />
    </label>
  );
}

function QuestionnaireImports({ token, sigLite, onImport }: { token: string; sigLite: boolean; onImport: (answers: Draft) => void }) {
  const toast = useToast();
  const apply = (source: string) => (res: QuestionnaireImport) => {
    onImport(Object.fromEntries(res.answers.map((a) => [a.controlId, { answer: a.answer, comment: a.comment }])));
    toast(`${res.controlsFilled} of ${res.controlsTotal} filled from ${source}. Review, then save.`);
  };
  return (
    <>
      <ImportButton<QuestionnaireImport> label="Import CAIQ" accept=".csv,text/csv" url={`/portal/${token}/caiq`} onResult={apply("CAIQ")} />
      {sigLite && <ImportButton<QuestionnaireImport> label="Import SIG Lite" accept=".csv,text/csv" url={`/portal/${token}/sig`} onResult={apply("SIG Lite")} />}
    </>
  );
}

function QuestionRow({ n, control, value, disabled, onChange }: { n: number; control: { id: string; question: string }; value: { answer: string; comment: string }; disabled: boolean; onChange: (v: { answer: string; comment: string }) => void }) {
  return (
    <fieldset className="qrow" style={{ border: 0, margin: 0, borderBottom: "1px solid var(--border)" }}>
      <legend className="sr-only">{control.question}</legend>
      <div className="row" style={{ gap: 12, flexWrap: "nowrap", alignItems: "flex-start" }}>
        <span className="step-num" aria-hidden="true">
          {n}
        </span>
        <span>{control.question}</span>
      </div>
      <div className="segmented" role="radiogroup" aria-label={control.question}>
        {ANSWERS.map(([v, label]) => (
          <label key={v}>
            <input type="radio" name={`q-${control.id}`} disabled={disabled} checked={value.answer === v} onChange={() => onChange({ ...value, answer: v })} />
            {label}
          </label>
        ))}
      </div>
      {value.answer && value.answer !== "YES" && (
        <div className="ctx">
          <label htmlFor={`ctx-${control.id}`} className="sr-only">
            Context
          </label>
          <input id={`ctx-${control.id}`} type="text" disabled={disabled} placeholder="Context, e.g. Planned for Q2" value={value.comment} onChange={(e) => onChange({ ...value, comment: e.target.value })} />
        </div>
      )}
    </fieldset>
  );
}
