"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, humanize } from "@/lib/api";
import type { Me, Role } from "@/lib/types";
import { SealMark } from "@/components/icons";
import { Avatar, Banner } from "@/components/primitives";
import { publish } from "@/components/session";

const WHAT: Record<Role, string> = {
  REQUESTER: "Requests vendors",
  PROCUREMENT: "Final approval",
  LEGAL: "MSA review",
  SECURITY: "SOC 2 and questionnaire",
  PRIVACY: "DPA and personal data",
  FINANCE: "Spend over $100k",
  EXECUTIVE: "Elevated and critical risk",
  ADMIN: "Everything",
};

interface AuthConfig { sso: boolean; demo: boolean }

const SSO_FAILED = "Single sign-on didn't finish. Try again or ask an admin to check your account";

export default function Login() {
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [users, setUsers] = useState<Me[] | null>(null);
  const [err, setErr] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("error") === "sso") setErr(SSO_FAILED);
    api<AuthConfig>("/auth/config")
      .then((c) => {
        setConfig(c);
        if (c.demo) return api<Me[]>("/auth/users").then(setUsers);
      })
      .catch((e: Error) => setErr(`${e.message}. Check the API is running`));
  }, []);

  const signIn = async (u: Me) => {
    setPending(u.id);
    try {
      const me = await api<Me>("/auth/login", { method: "POST", json: { email: u.email } });
      publish({ ...me, email: u.email });
      router.push(me.role === "REQUESTER" ? "/" : "/queue");
    } catch (e) {
      setErr((e as Error).message);
      setPending(null);
    }
  };

  return (
    <main className="login">
      <section className="login-art">
        <div className="lines" aria-hidden="true" />
        <div className="row" style={{ gap: 12, position: "relative" }}>
          <SealMark />
          <span style={{ fontFamily: "var(--display)", fontSize: 20 }}>Countersign</span>
        </div>
        <div style={{ position: "relative" }}>
          <h1>Every vendor, reviewed and signed.</h1>
        </div>
        <div className="sig" style={{ position: "relative" }}>Legal · Security · Privacy</div>
      </section>
      <section className="login-pick">
        <div className="stack-sm">
          <h1>Sign In</h1>
          {config?.demo && <p className="muted">Demo Mode · Pick A Person</p>}
        </div>
        {err && <Banner tone="bad">{err}.</Banner>}
        {config?.sso && (
          <a className="btn primary login-sso" href="/api/auth/oidc/start">
            Continue With SSO
          </a>
        )}
        {(config === null || config.demo) && <div className="people">
          {(users ?? []).map((u) => (
            <button key={u.id} className="person" onClick={() => signIn(u)} disabled={pending !== null} aria-busy={pending === u.id}>
              <Avatar name={u.name} />
              <span>
                <span className="strong" style={{ display: "block" }}>
                  {u.name}
                </span>
                <span className="role">
                  {humanize(u.role)} · {WHAT[u.role]}
                </span>
              </span>
            </button>
          ))}
          {users === null && !err && Array.from({ length: 8 }, (_, i) => <div key={i} className="skeleton" style={{ height: 60 }} />)}
        </div>}
      </section>
    </main>
  );
}
