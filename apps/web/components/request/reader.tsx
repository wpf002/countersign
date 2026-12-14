"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { api, evidence } from "@/lib/api";
import type { Finding, RequestDetail } from "@/lib/types";
import { Icon } from "../icons";
import { Empty, OutcomeBadge, Skeleton } from "../primitives";
import { effectiveOutcome, outcomeClass } from "./shared";

interface DocText { id: string; name: string; type: string; version: number; text: string; ocr: boolean }
interface Span { start: number; end: number; finding: Finding }

/** Citations carry offsets; fall back to a text search if the offsets drifted from the stored text. */
export function locateSpans(text: string, findings: Finding[]): Span[] {
  const spans: Span[] = [];
  for (const f of findings) {
    if (!f.citation) continue;
    const { start, end, quote } = f.citation;
    if (text.slice(start, end) === quote) spans.push({ start, end, finding: f });
    else {
      const at = text.indexOf(quote);
      if (at >= 0) spans.push({ start: at, end: at + quote.length, finding: f });
    }
  }
  spans.sort((a, b) => a.start - b.start);
  return spans.filter((s, i) => i === 0 || s.start >= (spans[i - 1]?.end ?? 0));
}

export function DocumentReader({ r, focusId, openFinding }: { r: RequestDetail; focusId: string | null; openFinding: (id: string) => void }) {
  const cited = useMemo(() => {
    const ids = new Set(r.findings.filter((f) => f.citation && f.documentId).map((f) => f.documentId));
    return r.documents.filter((d) => d.current && ids.has(d.id));
  }, [r.documents, r.findings]);
  const focusDoc = r.findings.find((f) => f.id === focusId)?.documentId;
  const [docId, setDocId] = useState<string | null>(focusDoc ?? cited[0]?.id ?? null);
  const [doc, setDoc] = useState<DocText | null>(null);
  const [err, setErr] = useState("");
  const [selected, setSelected] = useState<string | null>(focusId);
  const docRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!docId) return;
    setDoc(null);
    api<DocText>(`/documents/${docId}/text`).then(setDoc).catch((e: Error) => setErr(e.message));
  }, [docId]);

  const spans = useMemo(() => (doc ? locateSpans(doc.text, r.findings.filter((f) => f.documentId === doc.id)) : []), [doc, r.findings]);

  useEffect(() => {
    if (!selected || !doc) return;
    docRef.current?.querySelector(`[data-finding="${selected}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [selected, doc]);

  if (!cited.length) return <Empty icon="file" title="No Cited Documents" />;
  if (err) return <Empty icon="alert" title={err} />;
  const active = spans.find((s) => s.finding.id === selected)?.finding;

  return (
    <>
      {cited.length > 1 && (
        <div style={{ padding: "12px 20px", borderBottom: "1px solid var(--border)" }}>
          <div className="segmented" role="radiogroup" aria-label="Document">
            {cited.map((d) => (
              <label key={d.id}>
                <input type="radio" name="doc" checked={docId === d.id} onChange={() => setDocId(d.id)} />
                {evidence(d.type)} v{d.version}
              </label>
            ))}
          </div>
        </div>
      )}
      {!doc ? (
        <Skeleton rows={8} />
      ) : (
        <div className="reader">
          <div className="doc" ref={docRef} tabIndex={0} aria-label={`${doc.name} text`}>
            {renderWithMarks(doc.text, spans, selected, setSelected)}
          </div>
          <div className="index">
            {active && (
              <div className="card-pad stack-sm" style={{ padding: 12, marginBottom: 8, borderBottom: "1px solid var(--border)" }}>
                <OutcomeBadge outcome={effectiveOutcome(active)} />
                <span className="strong">{active.title}</span>
                <p className="small muted">{active.rationale}</p>
                <button className="btn sm" style={{ alignSelf: "flex-start" }} onClick={() => openFinding(active.id)}>
                  Open Finding
                  <Icon name="arrow" />
                </button>
              </div>
            )}
            {doc.ocr && (
              <span className="badge b-neutral" style={{ margin: "4px 12px" }} title="Read from page images. Check quotes against the original file.">
                OCR Text
              </span>
            )}
            <h3 style={{ padding: "4px 12px" }}>{spans.length} Cited Clauses</h3>
            {spans.map((s) => (
              <button key={s.finding.id} aria-current={selected === s.finding.id} onClick={() => setSelected(s.finding.id)}>
                <span className={`pip ${outcomeClass(effectiveOutcome(s.finding))}`} />
                <span className="small">{s.finding.title}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

function renderWithMarks(text: string, spans: Span[], selected: string | null, select: (id: string) => void) {
  const out: React.ReactNode[] = [];
  let cursor = 0;
  for (const s of spans) {
    if (s.start > cursor) out.push(text.slice(cursor, s.start));
    const id = s.finding.id;
    out.push(
      <mark
        key={id}
        data-finding={id}
        className={`${outcomeClass(effectiveOutcome(s.finding))} ${selected === id ? "on" : ""}`}
        role="button"
        tabIndex={0}
        aria-label={`${s.finding.title}: ${effectiveOutcome(s.finding).toLowerCase()}`}
        onClick={() => select(id)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            select(id);
          }
        }}
      >
        {text.slice(s.start, s.end)}
      </mark>,
    );
    cursor = s.end;
  }
  out.push(text.slice(cursor));
  return out;
}
