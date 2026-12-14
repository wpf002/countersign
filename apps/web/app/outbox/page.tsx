"use client";

import { useEffect, useState } from "react";
import { api, when } from "@/lib/api";
import { useRequireLogin } from "../ui";

interface Msg { id: string; channel: string; to: string; subject: string; body: string; createdAt: string; sentAt: string | null; error: string | null }

export default function Outbox() {
  const me = useRequireLogin();
  const [rows, setRows] = useState<Msg[] | null>(null);
  useEffect(() => {
    if (me) api<Msg[]>("/outbox").then(setRows);
  }, [me]);
  if (!me) return null;
  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>Outbox</h1>
          <p className="sub">Every email, Slack ping and ticket the workflow sent. Slack goes out live when SLACK_WEBHOOK_URL is set.</p>
        </div>
      </div>
      <section className="card">
        {rows === null ? (
          <div className="empty">Loading…</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>Channel</th>
                <th>To</th>
                <th>Message</th>
                <th>State</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id}>
                  <td className="small" style={{ whiteSpace: "nowrap" }}>{when(m.createdAt)}</td>
                  <td><span className="badge b-ghost">{m.channel}</span></td>
                  <td className="small mono">{m.to}</td>
                  <td>
                    <div style={{ fontWeight: 500 }}>{m.subject}</div>
                    <div className="muted small" style={{ whiteSpace: "pre-wrap" }}>{m.body}</div>
                  </td>
                  <td>{m.error ? <span className="badge b-bad" title={m.error}>Failed</span> : m.sentAt ? <span className="badge b-ok">Sent</span> : <span className="badge b-neutral">Queued</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}
