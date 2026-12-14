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
export const date = (s: string) => new Date(s).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join("");

const HOUR_MS = 3_600_000;
/** "in 6h", "2d ago": compact relative time for due dates and activity. */
export function relative(s: string, now = Date.now()): string {
  const diff = new Date(s).getTime() - now;
  const hours = Math.abs(diff) / HOUR_MS;
  const span = hours < 1 ? `${Math.max(1, Math.round(hours * 60))}m` : hours < 48 ? `${Math.round(hours)}h` : `${Math.round(hours / 24)}d`;
  return diff >= 0 ? `in ${span}` : `${span} ago`;
}
export const when = (s: string) => new Date(s).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const humanize = (s: string) => s.toLowerCase().replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const EVIDENCE: Record<string, string> = { MSA: "MSA", DPA: "DPA", SOC2: "SOC 2", ISO27001: "ISO 27001", QUESTIONNAIRE: "Questionnaire", PENTEST: "Pen Test", INSURANCE: "Insurance Certificate", BCP: "Business Continuity Plan", BRIDGE_LETTER: "Bridge Letter", OTHER: "Other" };
export const evidence = (t: string) => EVIDENCE[t] ?? humanize(t);
