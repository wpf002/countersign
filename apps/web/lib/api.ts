export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const res = await fetch(`/api${path}`, {
    credentials: "same-origin",
    ...rest,
    headers: { ...(json !== undefined ? { "content-type": "application/json" } : {}), ...(rest.headers ?? {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  if (res.status === 401 && typeof window !== "undefined" && !location.pathname.startsWith("/login") && !location.pathname.startsWith("/portal")) {
    location.href = "/login";
  }
  const text = await res.text();
  const data = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string })?.error ?? `Request failed (${res.status})`);
  return data as T;
}

export const days = (n: number) => (n < 1 ? `${Math.max(0, Math.round(n * 24))}h` : `${n.toFixed(1)}d`);
export const pct = (n: number | null | undefined) => (n == null ? "–" : `${Math.round(n * 100)}%`);
export const usd = (n: number) => `$${n.toLocaleString("en-US")}`;
export const when = (s: string) => new Date(s).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const humanize = (s: string) => s.toLowerCase().replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const EVIDENCE: Record<string, string> = { MSA: "MSA", DPA: "DPA", SOC2: "SOC 2", ISO27001: "ISO 27001", QUESTIONNAIRE: "Questionnaire", PENTEST: "Pen Test", INSURANCE: "Insurance Certificate", BCP: "Business Continuity Plan", OTHER: "Other" };
export const evidence = (t: string) => EVIDENCE[t] ?? humanize(t);
