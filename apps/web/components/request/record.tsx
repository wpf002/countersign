import { evidence, humanize, when } from "@/lib/api";
import type { RequestDetail } from "@/lib/types";
import { Icon } from "../icons";
import { Empty, Lanes } from "../primitives";

const ANSWER: Record<string, [string, string]> = { YES: ["b-ok", "Yes"], PARTIAL: ["b-wait", "Partial"], NO: ["b-risk", "No"], NA: ["b-neutral", "N/A"] };

export function Questionnaire({ r }: { r: RequestDetail }) {
  if (!r.controls.length) return <Empty icon="list" title="No Questionnaire For This Tier" />;
  const byId = new Map(r.answers.map((a) => [a.controlId, a]));
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Control</th>
            <th>Answer</th>
          </tr>
        </thead>
        <tbody>
          {r.controls.map((c) => {
            const a = byId.get(c.id);
            const [cls, label] = a ? (ANSWER[a.answer] ?? ["b-neutral", humanize(a.answer)]) : ["b-ghost", "Unanswered"];
            return (
              <tr key={c.id}>
                <td>
                  <div>{c.question}</div>
                  <div className="muted small mono">{c.id}</div>
                  {a?.comment && <p className="resolution" style={{ marginTop: 6 }}>{a.comment}</p>}
                </td>
                <td style={{ width: 140 }}>
                  <span className={`badge ${cls}`}>{label}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const describe = (action: string) => humanize(action.replace(/[._]/g, " "));

export function Activity({ r }: { r: RequestDetail }) {
  if (!r.audit.length) return <Empty icon="clock" title="No Activity" />;
  return (
    <ol className="timeline">
      {r.audit.map((a) => (
        <li key={a.id}>
          <span className="dot" aria-hidden="true" />
          <span>
            <span className="strong">{a.actor.split(" (")[0]}</span> <span className="muted">{describe(a.action)}</span>
          </span>
          <time dateTime={a.at}>{when(a.at)}</time>
        </li>
      ))}
    </ol>
  );
}

export function RequesterView({ r }: { r: RequestDetail }) {
  const waiting = r.tasks.filter((t) => t.status !== "DONE");
  return (
    <section className="card">
      <div className="card-head">
        <h2>Progress</h2>
        <span className="muted small tnum">
          {r.tasks.length - waiting.length} of {r.tasks.length} Done
        </span>
      </div>
      <div className="card-pad stack">
        <Lanes tasks={r.tasks.map((t) => ({ type: t.type, status: t.status, decision: t.decision, overdue: t.status !== "DONE" && new Date(t.slaDueAt) < new Date() }))} />
        <p>
          {r.status !== "IN_REVIEW"
            ? `${humanize(r.status)}.`
            : waiting.length
              ? `Waiting on ${waiting.map((t) => humanize(t.type)).join(", ")}.`
              : "Reviews done. Waiting on final sign-off."}
        </p>
        {r.missingEvidence.length > 0 && (
          <div className="banner warn">
            <Icon name="clock" />
            <div>Still needed from the vendor: {r.missingEvidence.map(evidence).join(", ")}</div>
          </div>
        )}
      </div>
    </section>
  );
}
