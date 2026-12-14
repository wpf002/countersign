/**
 * Integration tests against a real Postgres (DATABASE_URL). Run `pnpm db:seed` first;
 * tests create their own requests and never depend on seeded cases.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createDb } from "../src/db.js";
import { loadEnv } from "../src/env.js";

const env = loadEnv({ NODE_ENV: "test" });
const db = createDb(env.DATABASE_URL);
const FIX = join(__dirname, "../../../fixtures");
let app: Awaited<ReturnType<typeof buildApp>>["app"];
const ORIGIN = env.WEB_ORIGIN;

const fakeAi = async (_s: string, user: string) => {
  // Returns one real quote and one invented one; the invented one must be dropped.
  const real = user.includes("Each party's aggregate liability shall not exceed the amounts paid")
    ? "Each party's aggregate liability shall not exceed the amounts paid by Customer in the twelve (12) months before the claim."
    : "nothing";
  return JSON.stringify({
    findings: [
      { key: "LIABILITY_CAP", outcome: "ESCALATE", severity: "HIGH", rationale: "AI thinks the cap is too low for HR data", quote: real, confidence: 0.7 },
      { key: "INDEMNITY", outcome: "ESCALATE", severity: "HIGH", rationale: "invented", quote: "Customer shall indemnify Vendor for all claims whatsoever.", confidence: 0.9 },
    ],
  });
};

beforeAll(async () => {
  ({ app } = await buildApp({ db, env, complete: fakeAi }));
});
afterAll(async () => {
  await app.close();
  await db.$disconnect();
});

async function login(email: string) {
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email }, headers: { origin: ORIGIN } });
  expect(res.statusCode).toBe(200);
  const c = res.cookies.find((x) => x.name === "cs_session")!;
  return { cookie: `cs_session=${c.value}`, origin: ORIGIN };
}

function multipart(fields: Record<string, string>, file: { name: string; content: Buffer; type: string }) {
  const b = "----cs" + Math.random().toString(16).slice(2);
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`), file.content, Buffer.from(`\r\n--${b}--\r\n`));
  return { payload: Buffer.concat(parts), headers: { "content-type": `multipart/form-data; boundary=${b}` } };
}

const intake = {
  vendorName: `Test Vendor ${Date.now()}`,
  serviceDescription: "HR review tool",
  businessJustification: "We need structured performance reviews.",
  category: "SAAS",
  annualSpendUsd: 30000,
  dataTypes: ["PERSONAL"],
  access: "SSO_USER",
  criticality: "MEDIUM",
  usesVendorPaper: true,
  offshoreDataProcessing: false,
};

describe("security basics", () => {
  it("rejects unauthenticated access and foreign origins", async () => {
    expect((await app.inject({ method: "GET", url: "/api/requests" })).statusCode).toBe(401);
    const h = await login("dana@example.com");
    const bad = await app.inject({ method: "POST", url: "/api/requests", payload: intake, headers: { ...h, origin: "https://evil.example" } });
    expect(bad.statusCode).toBe(403);
  });
  it("rejects tampered session cookies", async () => {
    const h = await login("dana@example.com");
    const forged = h.cookie.replace(/cs_session=[^.]+/, "cs_session=someoneelse");
    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: forged } });
    expect(me.json()).toBeNull();
    expect((await app.inject({ method: "GET", url: "/api/requests", headers: { cookie: forged } })).statusCode).toBe(401);
  });
  it("requesters can't see other people's requests or reviewer data", async () => {
    const dana = await login("dana@example.com");
    const r = await app.inject({ method: "POST", url: "/api/requests", payload: { ...intake, vendorName: `Priv ${Date.now()}` }, headers: dana });
    const { id } = r.json();
    const view = (await app.inject({ method: "GET", url: `/api/requests/${id}`, headers: dana })).json();
    expect(view.findings).toEqual([]);
    expect(view.audit).toEqual([]);
    expect((await app.inject({ method: "GET", url: "/api/metrics", headers: dana })).statusCode).toBe(403);
  });
  it("rejects bad portal tokens and files that lie about their type", async () => {
    expect((await app.inject({ method: "GET", url: "/api/portal/not-a-real-token" })).statusCode).toBe(404);
    const legal = await login("leo@example.com");
    const dana = await login("dana@example.com");
    const { id } = (await app.inject({ method: "POST", url: "/api/requests", payload: { ...intake, vendorName: `Fake ${Date.now()}` }, headers: dana })).json();
    const mp = multipart({ type: "MSA" }, { name: "evil.pdf", content: Buffer.from("MZ\x90\x00 not a pdf"), type: "application/pdf" });
    const up = await app.inject({ method: "POST", url: `/api/requests/${id}/documents`, payload: mp.payload, headers: { ...legal, ...mp.headers } });
    expect(up.statusCode).toBe(415);
  });
});

describe("end-to-end standard request", () => {
  it("runs intake → analysis → vendor loop → reviews → gate → approval → package", async () => {
    const dana = await login("dana@example.com");
    const leo = await login("leo@example.com");
    const sam = await login("sam@example.com");
    const mara = await login("mara@example.com");
    const priya = await login("priya@example.com");

    const created = await app.inject({ method: "POST", url: "/api/requests", payload: intake, headers: dana });
    expect(created.statusCode).toBe(201);
    const { id, tier } = created.json();
    expect(tier).toBe("STANDARD");

    // contract upload as DOCX is extracted and reviewed
    const docxPath = join(FIX, "msa-middle.docx");
    const mp = multipart({ type: "MSA" }, { name: "msa-middle.docx", content: readFileSync(docxPath), type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
    const up = await app.inject({ method: "POST", url: `/api/requests/${id}/documents`, payload: mp.payload, headers: { ...leo, ...mp.headers } });
    expect(up.statusCode).toBe(201);
    await new Promise((r) => setTimeout(r, 300)); // AI review runs after the response

    let r = (await app.inject({ method: "GET", url: `/api/requests/${id}`, headers: leo })).json();
    const legal = r.findings.filter((f: { category: string }) => f.category !== "SECURITY");
    expect(legal.find((f: { key: string }) => f.key === "LIABILITY_CAP").outcome).toBe("FALLBACK");
    // AI disagreement kept, invented quote dropped
    expect(legal.some((f: { key: string }) => f.key === "AI:LIABILITY_CAP")).toBe(true);
    expect(legal.some((f: { key: string }) => f.key === "AI:INDEMNITY")).toBe(false);
    expect(r.missingEvidence).toEqual(expect.arrayContaining(["SOC2", "QUESTIONNAIRE", "DPA"]));
    expect(r.gate.ready).toBe(false);

    // vendor loop: invite, ask, vendor uploads PDF SOC 2 + answers → wait released
    const inv = (await app.inject({ method: "POST", url: `/api/requests/${id}/invites`, payload: { email: "sec@vendor.example" }, headers: sam })).json();
    const token = inv.url.split("/portal/")[1];
    const secTask = r.tasks.find((t: { type: string }) => t.type === "SECURITY");
    await app.inject({ method: "POST", url: `/api/tasks/${secTask.id}/start`, headers: sam });
    await app.inject({ method: "POST", url: `/api/requests/${id}/ask-vendor`, payload: { taskType: "SECURITY", message: "Please send your SOC 2." }, headers: sam });
    r = (await app.inject({ method: "GET", url: `/api/requests/${id}`, headers: sam })).json();
    expect(r.tasks.find((t: { type: string }) => t.type === "SECURITY").status).toBe("WAITING_VENDOR");

    const portal = (await app.inject({ method: "GET", url: `/api/portal/${token}` })).json();
    expect(portal.controls.length).toBeGreaterThan(5);
    expect(portal).not.toHaveProperty("findings");
    const pdf = multipart({ type: "SOC2", expiresAt: "2027-09-30" }, { name: "soc2.pdf", content: readFileSync(join(FIX, "soc2-northwind.pdf")), type: "application/pdf" });
    expect((await app.inject({ method: "POST", url: `/api/portal/${token}/documents`, payload: pdf.payload, headers: pdf.headers })).statusCode).toBe(201);
    const answers = portal.controls.map((c: { id: string }) => ({ controlId: c.id, answer: c.id === "PENTEST" ? "PARTIAL" : "YES" }));
    expect((await app.inject({ method: "PUT", url: `/api/portal/${token}/answers`, payload: { answers } })).statusCode).toBe(200);
    const dpa = multipart({ type: "DPA" }, { name: "dpa.txt", content: Buffer.from("Data Processing Addendum. Processor shall process personal data only on documented instructions."), type: "text/plain" });
    await app.inject({ method: "POST", url: `/api/portal/${token}/documents`, payload: dpa.payload, headers: dpa.headers });

    r = (await app.inject({ method: "GET", url: `/api/requests/${id}`, headers: sam })).json();
    expect(r.tasks.find((t: { type: string }) => t.type === "SECURITY").status).toBe("QUEUED");
    expect(r.missingEvidence).toEqual([]);
    const sec = r.findings.filter((f: { category: string }) => f.category === "SECURITY");
    expect(sec.map((f: { key: string }) => f.key)).toEqual(expect.arrayContaining(["CONTRADICTION:ACCESS_REVIEWS", "CONTROL_GAP:PENTEST"]));

    // role enforcement: security can't touch legal findings
    const legalFinding = r.findings.find((f: { key: string }) => f.key === "LIABILITY_CAP");
    expect((await app.inject({ method: "POST", url: `/api/findings/${legalFinding.id}`, payload: { action: "ACCEPT" }, headers: sam })).statusCode).toBe(403);

    // reviewers resolve everything flagged
    for (const f of r.findings.filter((x: { outcome: string; status: string }) => x.outcome !== "ACCEPTABLE" && x.status === "OPEN")) {
      const who = f.category === "SECURITY" ? sam : f.category === "PRIVACY" ? mara : leo;
      if (f.key === "CONTRADICTION:ACCESS_REVIEWS") {
        expect((await app.inject({ method: "POST", url: `/api/findings/${f.id}`, payload: { action: "RECLASSIFY", outcome: "FALLBACK", note: "One late review; acceptable." }, headers: who })).statusCode).toBe(200);
      } else {
        expect((await app.inject({ method: "POST", url: `/api/findings/${f.id}`, payload: { action: "ACCEPT", note: "Within tolerance for this deal." }, headers: who })).statusCode).toBe(200);
      }
    }
    // a miss the machine didn't catch
    await app.inject({ method: "POST", url: `/api/requests/${id}/findings`, payload: { category: "LEGAL", title: "No source code escrow", outcome: "FALLBACK", severity: "LOW", rationale: "Wanted for HR data portability." }, headers: leo });

    const approve = (who: { cookie: string; origin: string }, type: string, decision = "APPROVED") =>
      app.inject({ method: "POST", url: `/api/tasks/${r.tasks.find((t: { type: string }) => t.type === type).id}/complete`, payload: { decision, minutes: 20, note: "ok" }, headers: who });

    // decision blocked before reviews finish
    expect((await app.inject({ method: "POST", url: `/api/requests/${id}/decision`, payload: { decision: "APPROVED" }, headers: priya })).statusCode).toBe(409);
    expect((await approve(leo, "LEGAL")).statusCode).toBe(200);
    expect((await approve(sam, "SECURITY")).statusCode).toBe(200);
    expect((await approve(mara, "PRIVACY")).statusCode).toBe(200);
    expect((await approve(leo, "PROCUREMENT")).statusCode).toBe(403);
    expect((await approve(priya, "PROCUREMENT")).statusCode).toBe(200);

    r = (await app.inject({ method: "GET", url: `/api/requests/${id}`, headers: priya })).json();
    expect(r.gate).toEqual({ ready: true, blockers: [], rejected: false });
    expect((await app.inject({ method: "POST", url: `/api/requests/${id}/decision`, payload: { decision: "APPROVED" }, headers: priya })).statusCode).toBe(200);

    const pkg = (await app.inject({ method: "GET", url: `/api/requests/${id}/package`, headers: priya })).json();
    expect(pkg.decision.status).toBe("APPROVED");
    expect(pkg.reassessBy).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(pkg.evidence.map((e: { type: string }) => e.type)).toEqual(expect.arrayContaining(["MSA", "SOC2", "DPA"]));
    const md = await app.inject({ method: "GET", url: `/api/requests/${id}/package?format=md`, headers: priya });
    expect(md.body).toContain("# Approval Package");

    const ev = (await app.inject({ method: "GET", url: "/api/eval", headers: priya })).json();
    expect(ev.offline.passes).toBe(true);
    expect(ev.live.n).toBeGreaterThan(0);
    expect(ev.missedByMachine).toBeGreaterThan(0);

    const m = (await app.inject({ method: "GET", url: "/api/metrics", headers: priya })).json();
    expect(m.comparison.find((c: { tier: string }) => c.tier === "ALL").baseline.n).toBeGreaterThan(0);
  });

  it("elevated requests need exec last, and critical exceptions need exec", async () => {
    const dana = await login("dana@example.com");
    const sam = await login("sam@example.com");
    const eve = await login("eve@example.com");
    const { id, tier } = (await app.inject({ method: "POST", url: "/api/requests", payload: { ...intake, vendorName: `Elev ${Date.now()}`, access: "PRODUCTION" }, headers: dana })).json();
    expect(tier).toBe("ELEVATED");
    const soc = multipart({ type: "SOC2" }, { name: "lumora.txt", content: readFileSync(join(FIX, "soc2-lumora.txt")), type: "text/plain" });
    await app.inject({ method: "POST", url: `/api/requests/${id}/documents`, payload: soc.payload, headers: { ...sam, ...soc.headers } });
    const r = (await app.inject({ method: "GET", url: `/api/requests/${id}`, headers: eve })).json();
    const exec = r.tasks.find((t: { type: string }) => t.type === "EXECUTIVE");
    const early = await app.inject({ method: "POST", url: `/api/tasks/${exec.id}/complete`, payload: { decision: "APPROVED" }, headers: eve });
    expect(early.statusCode).toBe(409);
    const qualified = r.findings.find((f: { key: string }) => f.key === "SOC2_QUALIFIED");
    expect(qualified.severity).toBe("CRITICAL");
    const exBody = { findingId: qualified.id, title: "Qualified SOC 2", rationale: "Vendor fixing MFA by Q2", compensatingControls: "IP allowlist + our own MFA proxy", expiresAt: new Date(Date.now() + 90 * 86_400_000).toISOString() };
    expect((await app.inject({ method: "POST", url: `/api/requests/${id}/exceptions`, payload: exBody, headers: sam })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: `/api/requests/${id}/exceptions`, payload: exBody, headers: eve })).statusCode).toBe(201);
    const tooLong = { ...exBody, expiresAt: new Date(Date.now() + 500 * 86_400_000).toISOString() };
    expect((await app.inject({ method: "POST", url: `/api/requests/${id}/exceptions`, payload: tooLong, headers: eve })).statusCode).toBe(400);
  });
});

describe("vendor registry", () => {
  it("lists vendors with standing for reviewers and refuses requesters", async () => {
    const requester = await login("dana@example.com");
    expect((await app.inject({ method: "GET", url: "/api/vendors", headers: requester })).statusCode).toBe(403);

    const name = `Registry Vendor ${Date.now()}`;
    const created = await app.inject({ method: "POST", url: "/api/requests", payload: { ...intake, vendorName: name }, headers: requester });
    expect(created.statusCode).toBe(201);

    const reviewer = await login("priya@example.com");
    const res = await app.inject({ method: "GET", url: "/api/vendors", headers: reviewer });
    expect(res.statusCode).toBe(200);
    const row = (res.json() as { name: string; standing: string; requestCount: number; reassessBy: string | null; latest: { reference: string } }[]).find((v) => v.name === name);
    expect(row).toMatchObject({ standing: "IN_REVIEW", requestCount: 1, reassessBy: null });
    expect(row?.latest.reference).toMatch(/^CS-\d{4}$/);
  });
});
