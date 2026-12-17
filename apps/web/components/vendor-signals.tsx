"use client";

import { useEffect, useState } from "react";
import { api, when } from "@/lib/api";
import type { VendorRow } from "@/lib/types";
import { Modal, Skeleton, useToast } from "./primitives";

type SignalStatus = "PASS" | "WARN" | "FAIL";

interface Scan {
  domain: string;
  status: SignalStatus;
  signals: { key: string; label: string; status: SignalStatus; detail: string }[];
  error: string | null;
  scannedAt: string;
}

const BADGE: Record<SignalStatus, string> = { PASS: "b-ok", WARN: "b-wait", FAIL: "b-risk" };
const WORD: Record<SignalStatus, string> = { PASS: "Clear", WARN: "Warnings", FAIL: "Failing" };

export const SIGNAL_RANK: Record<SignalStatus, number> = { PASS: 0, WARN: 1, FAIL: 2 };

function SignalsModal({ vendor, onClose, onScanned }: { vendor: VendorRow; onClose: () => void; onScanned: (status: SignalStatus) => void }) {
  const toast = useToast();
  const [scan, setScan] = useState<Scan | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Scan | null>(`/vendors/${vendor.id}/signals`)
      .then(setScan)
      .catch((e: Error) => toast(e.message, true));
  }, [vendor.id, toast]);

  const rescan = async () => {
    setBusy(true);
    try {
      const fresh = await api<Scan>(`/vendors/${vendor.id}/signals`, { method: "POST" });
      setScan(fresh);
      onScanned(fresh.status);
    } catch (e) {
      toast((e as Error).message, true);
    }
    setBusy(false);
  };

  return (
    <Modal
      title={`${vendor.name} Signals`}
      onClose={onClose}
      footer={
        <button className="btn primary" onClick={rescan} disabled={busy}>
          {busy ? "Scanning" : "Scan Now"}
        </button>
      }
    >
      {scan === undefined && <Skeleton rows={4} />}
      {scan === null && <p className="muted">Not Scanned Yet</p>}
      {scan && (
        <div className="stack-sm">
          <span className="muted small">
            {scan.domain} · {when(scan.scannedAt)}
          </span>
          {scan.error && <p className="strong">{scan.error}</p>}
          <ul className="signal-list">
            {scan.signals.map((s) => (
              <li key={s.key}>
                <span className={`badge ${BADGE[s.status]}`}>{s.label}</span>
                <span className="small">{s.detail}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}

/** Latest outside-in scan for one vendor row; opens the detail and a rescan. */
export function SignalsCell({ vendor }: { vendor: VendorRow }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState(vendor.signals?.status);
  if (!vendor.domain) return <span className="muted">–</span>;
  return (
    <>
      <button type="button" className="btn quiet signal-btn" onClick={() => setOpen(true)} aria-label={`${vendor.name} signals: ${status ? WORD[status] : "not scanned"}`}>
        {status ? <span className={`badge ${BADGE[status]}`}>{WORD[status]}</span> : <span className="muted small">Not Scanned</span>}
      </button>
      {open && <SignalsModal vendor={vendor} onClose={() => setOpen(false)} onScanned={setStatus} />}
    </>
  );
}
