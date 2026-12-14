"use client";

import Link from "next/link";
import { use, useCallback, useEffect, useState } from "react";
import { api, days, humanize, usd, when } from "@/lib/api";
import type { RequestDetail } from "@/lib/types";
import { Icon } from "@/components/icons";
import { Banner, Monogram, Skeleton, StatusBadge, TierMark, useToast } from "@/components/primitives";
import { HeaderActions } from "@/components/request/actions";
import { Findings } from "@/components/request/findings";
import { Cycle, Evidence, Exceptions, Gate, Reasons, VendorContact } from "@/components/request/rail";
import { DocumentReader } from "@/components/request/reader";
import { Activity, Questionnaire, RequesterView } from "@/components/request/record";
import { Reviews } from "@/components/request/reviews";
import { DAY_MS, effectiveOutcome, type Act } from "@/components/request/shared";
import { isReviewer, useRequireLogin } from "@/components/session";

type Tab = "findings" | "documents" | "questionnaire" | "activity";

export default function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const me = useRequireLogin();
  const toast = useToast();
  const [r, setR] = useState<RequestDetail | null>(null);
  const [err, setErr] = useState("");
  const [modal, setModal] = useState<React.ReactNode>(null);
  const [tab, setTab] = useState<Tab>("findings");
  const [focusId, setFocusId] = useState<string | null>(null);

  const load = useCallback(() => {
    api<RequestDetail>(`/requests/${id}`)
      .then(setR)
      .catch((e: Error) => setErr(e.message));
  }, [id]);
  useEffect(() => {
    if (me) load();
  }, [me, load]);

  const act: Act = useCallback(
    async (fn, ok, predict) => {
      if (predict) {
        setR((current) => (current ? predict(current) : current));
        setModal(null);
      }
      try {
        await fn();
        if (ok) toast(ok);
        setModal(null);
      } catch (e) {
        toast((e as Error).message, true);
      }
      load();
    },
    [load, toast],
  );

  if (!me) return null;
  if (err)
    return (
      <main className="page">
        <Banner tone="bad">{err}</Banner>
      </main>
    );
  if (!r)
    return (
      <main className="page">
        <div className="skeleton" style={{ height: 56, width: 360, marginBottom: 24 }} />
        <div className="card">
          <Skeleton rows={6} />
        </div>
      </main>
    );

  const reviewer = isReviewer(me);
  const open = r.status === "IN_REVIEW";
  const flagged = r.findings.filter((f) => f.status === "OPEN" && effectiveOutcome(f) !== "ACCEPTABLE").length;
  const panel = { r, me, open, act, setModal };
  const showInDocument = (fid: string) => {
    setFocusId(fid);
    setTab("documents");
  };
  const openFinding = (fid: string) => {
    setFocusId(fid);
    setTab("findings");
  };
  const tabs: [Tab, string, number | null][] = [
    ["findings", "Findings", flagged],
    ["documents", "Documents", null],
    ["questionnaire", "Questionnaire", r.controls.length ? r.answers.length : null],
    ["activity", "Activity", null],
  ];

  return (
    <main className="page">
      <header className="page-head">
        <div>
          <nav className="eyebrow" aria-label="Breadcrumb">
            <Link href="/">Requests</Link>
            <Icon name="chevron" size={12} />
            <span className="mono">{r.reference}</span>
          </nav>
          <div className="row" style={{ gap: 16, flexWrap: "nowrap" }}>
            <Monogram name={r.vendor.name} large />
            <div className="stack-sm" style={{ gap: 6 }}>
              <h1>{r.vendor.name}</h1>
              <div className="row" style={{ gap: 12 }}>
                <TierMark tier={r.tier} />
                <StatusBadge status={r.status} />
                {r.sampled && <span className="badge b-wait plain" title="Picked for a random second look">Sampled</span>}
                <span className="muted small">
                  {r.intake.serviceDescription} · {usd(r.intake.annualSpendUsd)}/yr · {r.requester.name}
                </span>
              </div>
            </div>
          </div>
        </div>
        <HeaderActions {...panel} />
      </header>

      {!open && (
        <div style={{ marginBottom: 24 }}>
          <Banner tone={r.status === "APPROVED" ? "ok" : r.status === "WITHDRAWN" ? "warn" : "bad"}>
            <span className="strong">{humanize(r.status)}</span>
            {r.closedAt && ` ${when(r.closedAt)}`} · {days(r.cycle.elapsedMs / DAY_MS)} total
            {r.decisionNote && <p className="small">{r.decisionNote}</p>}
          </Banner>
        </div>
      )}

      <div className="workbench">
        <div className="stack">
          {reviewer ? (
            <>
              <Reviews {...panel} />
              <section className="card">
                <div className="tabs" role="tablist" aria-label="Request detail">
                  {tabs.map(([key, label, count]) => (
                    <button key={key} role="tab" id={`tab-${key}`} aria-selected={tab === key} aria-controls={`panel-${key}`} className="tab" onClick={() => setTab(key)}>
                      {label}
                      {count != null && <span className={`n ${key === "findings" && count ? "risk" : ""}`}>{count}</span>}
                    </button>
                  ))}
                </div>
                <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
                  {tab === "findings" && <Findings {...panel} focusId={focusId} showInDocument={showInDocument} />}
                  {tab === "documents" && <DocumentReader r={r} focusId={focusId} openFinding={openFinding} />}
                  {tab === "questionnaire" && <Questionnaire r={r} />}
                  {tab === "activity" && <Activity r={r} />}
                </div>
              </section>
            </>
          ) : (
            <RequesterView r={r} />
          )}
        </div>
        <aside className="rail">
          {reviewer && open && <Gate r={r} />}
          <Cycle r={r} />
          <Evidence {...panel} />
          {reviewer && <VendorContact {...panel} />}
          <Reasons r={r} />
          {reviewer && r.exceptions.length > 0 && <Exceptions r={r} />}
        </aside>
      </div>
      {modal}
    </main>
  );
}
