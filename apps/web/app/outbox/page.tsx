"use client";

import { useEffect, useState } from "react";
import { api, when } from "@/lib/api";
import { Icon, type IconName } from "@/components/icons";
import { Empty, Skeleton, useToast } from "@/components/primitives";
import { useRequireLogin } from "@/components/session";

interface Msg { id: string; channel: string; to: string; subject: string; body: string; createdAt: string; sentAt: string | null; error: string | null; attempts: number }

const CHANNEL_ICON: Record<string, IconName> = { EMAIL: "mail", SLACK: "slack", TICKET: "ticket" };

export default function Outbox() {
  const me = useRequireLogin();
  const [rows, setRows] = useState<Msg[] | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const toast = useToast();
  const load = () => api<Msg[]>("/outbox").then(setRows);
  useEffect(() => {
    if (me) load();
  }, [me]);
  const retry = async (id: string) => {
    setRows((current) => current?.map((m) => (m.id === id ? { ...m, error: null, attempts: 0 } : m)) ?? null);
    try {
      await api(`/outbox/${id}/retry`, { method: "POST" });
      toast("Queued For Retry");
    } catch (e) {
      toast((e as Error).message, true);
      await load();
    }
  };
  if (!me) return null;

  return (
    <main className="page narrow">
      <div className="page-head">
        <h1>Outbox</h1>
        {rows && <span className="muted small tnum">{rows.length} Messages</span>}
      </div>
      <section className="card">
        {rows === null ? (
          <Skeleton />
        ) : rows.length === 0 ? (
          <Empty icon="send" title="Nothing Sent Yet" />
        ) : (
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {rows.map((m) => {
              const isOpen = expanded === m.id;
              return (
                <li key={m.id} style={{ borderBottom: "1px solid var(--border)" }}>
                  <button
                    className="qrow"
                    style={{ width: "100%", border: 0, background: "none", font: "inherit", color: "inherit", textAlign: "left", cursor: "pointer", borderBottom: 0 }}
                    aria-expanded={isOpen}
                    aria-controls={`msg-${m.id}`}
                    onClick={() => setExpanded(isOpen ? null : m.id)}
                  >
                    <span className="row" style={{ gap: 12, flexWrap: "nowrap", minWidth: 0 }}>
                      <span className="monogram" aria-hidden="true">
                        <Icon name={CHANNEL_ICON[m.channel] ?? "send"} />
                      </span>
                      <span style={{ minWidth: 0 }}>
                        <span className="strong" style={{ display: "block" }}>
                          {m.subject}
                        </span>
                        <span className="muted small mono">{m.to}</span>
                      </span>
                    </span>
                    <span className="row" style={{ gap: 12 }}>
                      <span className="muted small">{when(m.createdAt)}</span>
                      {m.error ? <span className="badge b-risk" title={m.error}>Failed</span> : m.sentAt ? <span className="badge b-ok">Sent</span> : <span className="badge b-neutral">Queued</span>}
                    </span>
                  </button>
                  {isOpen && (
                    <div id={`msg-${m.id}`} className="small" style={{ padding: "0 20px 16px 64px", whiteSpace: "pre-wrap", color: "var(--text-2)" }}>
                      {m.body}
                      {m.error && (
                        <div className="row" style={{ gap: 12, marginTop: 12 }}>
                          <span className="muted tnum">
                            {m.error} · {m.attempts} {m.attempts === 1 ? "Attempt" : "Attempts"}
                          </span>
                          {me.role === "ADMIN" && !m.sentAt && (
                            <button className="btn sm" onClick={() => retry(m.id)}>
                              Retry
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </main>
  );
}
