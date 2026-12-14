"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, humanize } from "@/lib/api";
import type { Me, Role } from "@/lib/types";
import { publish } from "../ui";

const WHAT: Record<Role, string> = {
  REQUESTER: "Asks for a new vendor and tracks it",
  PROCUREMENT: "Owns the process and gives final approval",
  LEGAL: "Reviews the MSA against the playbook",
  SECURITY: "Reviews SOC 2, questionnaire and evidence",
  PRIVACY: "Reviews DPA and personal data use",
  FINANCE: "Signs off on spend over $100k",
  EXECUTIVE: "Signs off on elevated vendors and critical risk",
  ADMIN: "Everything, plus baseline import",
};

export default function Login() {
  const [users, setUsers] = useState<Me[]>([]);
  const [err, setErr] = useState("");
  const router = useRouter();
  useEffect(() => {
    api<Me[]>("/auth/users").then(setUsers).catch((e) => setErr(e.message));
  }, []);
  return (
    <main className="page" style={{ maxWidth: 900 }}>
      <div className="page-head">
        <div>
          <h1>Sign In</h1>
          <p className="sub">Demo mode: pick a person to act as. Production uses your SSO.</p>
        </div>
      </div>
      {err && <div className="banner bad">{err}. Is the API running on port 4000?</div>}
      <div className="login-grid">
        {users.map((u) => (
          <button
            key={u.id}
            className="card login-card"
            onClick={async () => {
              const me = await api<Me>("/auth/login", { method: "POST", json: { email: u.email } });
              publish({ ...me, email: u.email });
              router.push(me.role === "REQUESTER" ? "/" : "/queue");
            }}
          >
            <div className="spread">
              <strong>{u.name}</strong>
              <span className="badge b-ghost">{humanize(u.role)}</span>
            </div>
            <p className="muted small" style={{ marginTop: 6 }}>
              {WHAT[u.role]}
            </p>
          </button>
        ))}
      </div>
    </main>
  );
}
