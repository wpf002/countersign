"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, humanize } from "@/lib/api";
import type { Me, Outcome, Tier } from "@/lib/types";

/* ---------------------------------------------------------------- session */

let cachedMe: Me | null | undefined;
const listeners = new Set<(m: Me | null) => void>();

export function useMe(enabled = true): Me | null | undefined {
  const [me, setMe] = useState<Me | null | undefined>(cachedMe);
  useEffect(() => {
    listeners.add(setMe);
    if (enabled && cachedMe === undefined) {
      api<Me | null>("/auth/me")
        .then((m) => publish(m))
        .catch(() => publish(null));
    }
    return () => {
      listeners.delete(setMe);
    };
  }, [enabled]);
  return me;
}
export function publish(m: Me | null) {
  cachedMe = m;
  listeners.forEach((l) => l(m));
}

export const isReviewer = (m: Me | null | undefined) => !!m && m.role !== "REQUESTER";

/* ---------------------------------------------------------------- top bar */

export function TopBar() {
  const path = usePathname();
  const router = useRouter();
  const me = useMe(!path.startsWith("/portal"));
  if (path.startsWith("/portal")) return null;
  const links = [
    { href: "/", label: "Requests" },
    ...(isReviewer(me) ? [{ href: "/queue", label: "My Queue" }, { href: "/metrics", label: "Metrics" }, { href: "/outbox", label: "Outbox" }] : []),
  ];
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link href="/" className="brand">
          <span className="seal" aria-hidden>
            C
          </span>
          Countersign
        </Link>
        <nav className="nav">
          {me &&
            links.map((l) => (
              <Link key={l.href} href={l.href} className={(l.href === "/" ? path === "/" || path.startsWith("/requests") : path.startsWith(l.href)) ? "on" : ""}>
                {l.label}
              </Link>
            ))}
        </nav>
        {me && (
          <div className="who">
            <span>
              {me.name} · {humanize(me.role)}
            </span>
            <button
              className="btn sm"
              onClick={async () => {
                await api("/auth/logout", { method: "POST" });
                publish(null);
                router.push("/login");
              }}
            >
              Switch User
            </button>
          </div>
        )}
      </div>
    </header>
  );
}

/* ---------------------------------------------------------------- badges */

export function TierBadge({ tier }: { tier: Tier }) {
  const cls = tier === "FAST_LANE" ? "b-fast" : tier === "STANDARD" ? "b-standard" : "b-elevated";
  return <span className={`badge ${cls}`}>{humanize(tier)}</span>;
}

export function OutcomeBadge({ outcome }: { outcome: Outcome }) {
  const map = { ACCEPTABLE: ["b-ok", "Acceptable"], FALLBACK: ["b-warn", "Fallback"], ESCALATE: ["b-bad", "Escalate"] } as const;
  const [cls, label] = map[outcome];
  return <span className={`badge ${cls}`}>{label}</span>;
}

export function StatusBadge({ status }: { status: string }) {
  const cls = status === "APPROVED" ? "b-ok" : status === "REJECTED" ? "b-bad" : status === "IN_REVIEW" ? "b-neutral" : "b-ghost";
  return <span className={`badge ${cls}`}>{humanize(status)}</span>;
}

/* ---------------------------------------------------------------- toasts + modal */

const ToastCtx = createContext<(msg: string, err?: boolean) => void>(() => {});
export function useToast() {
  return useContext(ToastCtx);
}
export function ToastHost({ children }: { children: React.ReactNode }) {
  const [t, setT] = useState<{ msg: string; err: boolean } | null>(null);
  const show = useCallback((msg: string, err = false) => {
    setT({ msg, err });
    setTimeout(() => setT(null), 4000);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {t && (
        <div className={`toast ${t.err ? "err" : ""}`} role="status">
          {t.msg}
        </div>
      )}
    </ToastCtx.Provider>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="card modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="card-head">
          <h2>{title}</h2>
          <button className="btn quiet" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="card-pad stack">{children}</div>
      </div>
    </div>
  );
}

export function useRequireLogin() {
  const me = useMe();
  const router = useRouter();
  useEffect(() => {
    if (me === null) router.replace("/login");
  }, [me, router]);
  return me;
}
