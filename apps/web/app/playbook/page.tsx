"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { CheckSummary, ClauseEditor, ClauseList, History, type CheckResult, type Clause, type Draft, type LimitField, type VersionRow, limitValue } from "@/components/playbook";
import { Skeleton, useToast } from "@/components/primitives";
import { useRequireLogin } from "@/components/session";

interface View {
  active: Draft & { version: string; number: number | null };
  fields: LimitField[];
  canEdit: boolean;
  versions: VersionRow[];
}

const draftOf = (d: Draft): Draft => structuredClone({ clauses: d.clauses, limits: d.limits });
const clauseKey = (c: Clause) => JSON.stringify([c.title, c.preferred, c.fallback, c.unacceptable, c.suggestion, c.enabled]);

/** Clause keys whose text, switch or limits differ from the version in force. */
function editedClauses(draft: Draft, active: Draft, fields: LimitField[]): Set<string> {
  const edited = new Set<string>();
  const base = new Map(active.clauses.map((c) => [c.key, c]));
  for (const c of draft.clauses) {
    const was = base.get(c.key);
    if (!was || clauseKey(was) !== clauseKey(c)) edited.add(c.key);
  }
  for (const f of fields) if (limitValue(draft.limits, f.key) !== limitValue(active.limits, f.key)) edited.add(f.clause);
  if (draft.limits.preferredLaw.join(",") !== active.limits.preferredLaw.join(",")) edited.add("GOVERNING_LAW");
  return edited;
}

/** Disabled reason for Publish, or null when it can go. */
function publishBlocker(edited: number, check: CheckResult | null, note: string): string | null {
  if (!edited) return "No changes";
  if (!check) return "Run Check first";
  if (check.errors.length) return "Fix the errors first";
  if (check.report?.passes === false) return "Fails the gold-set bar";
  if (!note.trim()) return "Add a change note";
  return null;
}

function usePlaybook(enabled: boolean) {
  const toast = useToast();
  const [view, setView] = useState<View | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const v = await api<View>("/playbook");
    setView(v);
    setDraft(draftOf(v.active));
    setCheck(null);
    setNote("");
  }, []);
  useEffect(() => {
    if (enabled) load().catch((e: Error) => toast(e.message, true));
  }, [enabled, load, toast]);

  const change = (next: (d: Draft) => Draft) => {
    setDraft((d) => (d ? next(d) : d));
    setCheck(null);
  };
  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const runCheck = () => run(async () => setCheck(await api<CheckResult>("/playbook/check", { method: "POST", json: draft })));
  const publish = () =>
    run(async () => {
      const res = await api<{ version: string }>("/playbook", { method: "POST", json: { ...draft, note } });
      toast(`Published ${res.version}`);
      await load();
    });
  const loadVersion = (n: number) =>
    run(async () => {
      const old = await api<Draft>(`/playbook/versions/${n}`);
      change(() => draftOf(old));
      setNote(`Restore v${n}`);
      toast(`Loaded v${n}. Check, then publish to restore it.`);
    });
  return { view, draft, check, note, setNote, busy, change, runCheck, publish, loadVersion };
}

function CheckCard({ busy, edited, check, titles, note, setNote, blocker, onCheck, onPublish }: {
  busy: boolean;
  edited: number;
  check: CheckResult | null;
  titles: Map<string, string>;
  note: string;
  setNote: (note: string) => void;
  blocker: string | null;
  onCheck: () => void;
  onPublish: () => void;
}) {
  return (
    <section className="card">
      <div className="card-head">
        <h2 style={{ fontSize: 18 }}>Gold-Set Check</h2>
        <button type="button" className="btn sm" disabled={busy || !edited} title={edited ? undefined : "No changes"} onClick={onCheck}>
          Check
        </button>
      </div>
      <div className="card-pad stack">
        {check ? <CheckSummary result={check} titles={titles} /> : <span className="muted small">{edited ? "Not Checked" : "No Edits"}</span>}
        <div className="field">
          <label htmlFor="note">Change Note</label>
          <input id="note" type="text" maxLength={500} placeholder="Raise cyber cover to $10M" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </div>
      <div className="card-foot">
        <span title={blocker ?? undefined}>
          <button type="button" className="btn primary" disabled={busy || blocker !== null} onClick={onPublish}>
            Publish
          </button>
        </span>
      </div>
    </section>
  );
}

export default function PlaybookPage() {
  const me = useRequireLogin();
  const [selected, setSelected] = useState("LIABILITY_CAP");
  const { view, draft, check, note, setNote, busy, change, runCheck, publish, loadVersion } = usePlaybook(Boolean(me));
  const edited = useMemo(() => (view && draft ? editedClauses(draft, view.active, view.fields) : new Set<string>()), [view, draft]);
  const titles = useMemo(() => new Map(draft?.clauses.map((c) => [c.key, c.title]) ?? []), [draft]);
  if (!me) return null;

  const clause = draft?.clauses.find((c) => c.key === selected);
  return (
    <main className="page">
      <div className="page-head">
        <h1>Playbook</h1>
        {view && (
          <div className="row">
            <span className="badge b-ghost mono">{view.active.version}</span>
            {edited.size > 0 && <span className="badge b-accent tnum">{edited.size} Edited</span>}
          </div>
        )}
      </div>
      {!view || !draft || !clause ? (
        <section className="card card-pad">
          <Skeleton rows={8} />
        </section>
      ) : (
        <div className="workbench">
          <section className="card pb-grid">
            <ClauseList clauses={draft.clauses} edited={edited} selected={selected} onSelect={setSelected} />
            <ClauseEditor
              clause={clause}
              fields={view.fields}
              limits={draft.limits}
              readOnly={!view.canEdit}
              onClause={(patch) => change((d) => ({ ...d, clauses: d.clauses.map((c) => (c.key === clause.key ? { ...c, ...patch } : c)) }))}
              onLimit={(key, value) => change((d) => ({ ...d, limits: { ...d.limits, [key]: value } }))}
              onLaw={(preferredLaw) => change((d) => ({ ...d, limits: { ...d.limits, preferredLaw } }))}
            />
          </section>
          <aside className="rail">
            {view.canEdit && (
              <CheckCard busy={busy} edited={edited.size} check={check} titles={titles} note={note} setNote={setNote} blocker={publishBlocker(edited.size, check, note)} onCheck={runCheck} onPublish={publish} />
            )}
            <section className="card">
              <div className="card-head">
                <h2 style={{ fontSize: 18 }}>History</h2>
              </div>
              <div className="card-pad">
                <History versions={view.versions} active={view.active.number} canEdit={view.canEdit} onLoad={loadVersion} />
              </div>
            </section>
          </aside>
        </div>
      )}
    </main>
  );
}
