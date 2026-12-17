/**
 * Integration tests against a real Postgres (DATABASE_URL). Run `pnpm db:seed` first;
 * tests create their own requests and never depend on seeded cases.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DomainObservations } from "@countersign/core";
import { buildApp } from "../src/app.js";
import { createDb } from "../src/db.js";
import { loadEnv } from "../src/env.js";
import { UnscannableDomain, scanDomain } from "../src/lib/domain-scan.js";
import { renewalSweep } from "../src/renewals.js";
import { FIX, intake, multipart, sessionCache } from "./helpers.js";

const env = loadEnv({ NODE_ENV: "test" });
const db = createDb(env.DATABASE_URL);
let app: Awaited<ReturnType<typeof buildApp>>["app"];
let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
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
  ({ app, ctx } = await buildApp({ db, env, complete: fakeAi, scanDomain: async () => observed }));
});
afterAll(async () => {
  await app.close();
  await db.$disconnect();
});

const healthyDomain = { tlsDaysLeft: 200, tlsError: null, hsts: true, spf: true, dmarcPolicy: "reject" as const };
let observed: DomainObservations = healthyDomain;

const login = sessionCache(() => app, ORIGIN);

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

describe("vendor lifecycle", () => {
  it("withdraws a request, then reassesses the vendor from the same intake", async () => {
    const dana = await login("dana@example.com");
    const priya = await login("priya@example.com");
    const leo = await login("leo@example.com");
    const name = `Lifecycle Vendor ${Date.now()}`;
    const { id } = (await app.inject({ method: "POST", url: "/api/requests", payload: { ...intake, vendorName: name }, headers: dana })).json();

    const vendors = (await app.inject({ method: "GET", url: "/api/vendors", headers: priya })).json() as { id: string; name: string }[];
    const vendorId = vendors.find((v) => v.name === name)!.id;
    expect((await app.inject({ method: "POST", url: `/api/vendors/${vendorId}/reassess`, headers: priya })).statusCode).toBe(409);

    expect((await app.inject({ method: "POST", url: `/api/requests/${id}/withdraw`, payload: {}, headers: leo })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: `/api/requests/${id}/withdraw`, payload: { note: "Picked another tool" }, headers: dana })).statusCode).toBe(200);
    const closed = (await app.inject({ method: "GET", url: `/api/requests/${id}`, headers: dana })).json();
    expect(closed.status).toBe("WITHDRAWN");
    expect(closed.tasks.every((t: { status: string }) => t.status === "DONE")).toBe(true);

    expect((await app.inject({ method: "POST", url: `/api/vendors/${vendorId}/reassess`, headers: dana })).statusCode).toBe(403);
    const again = await app.inject({ method: "POST", url: `/api/vendors/${vendorId}/reassess`, headers: priya });
    expect(again.statusCode).toBe(201);
    const fresh = (await app.inject({ method: "GET", url: `/api/requests/${again.json().id}`, headers: priya })).json();
    expect(fresh).toMatchObject({ status: "IN_REVIEW", requester: { email: "dana@example.com" } });
    expect(fresh.intake.serviceDescription).toBe(intake.serviceDescription);
  });

  it("exports the registry as CSV", async () => {
    const priya = await login("priya@example.com");
    const res = await app.inject({ method: "GET", url: "/api/vendors/export", headers: priya });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/csv/);
    expect(res.body.split("\r\n")[0]).toBe("Vendor,Domain,Reference,Tier,Standing,Residual Risk,Reassess By,Next Evidence Expiry,Requests");
  });

  it("exports a tracked-changes redline for open contract findings", async () => {
    const dana = await login("dana@example.com");
    const leo = await login("leo@example.com");
    const { id } = (await app.inject({ method: "POST", url: "/api/requests", payload: { ...intake, vendorName: `Redline ${Date.now()}` }, headers: dana })).json();
    expect((await app.inject({ method: "GET", url: `/api/requests/${id}/redline`, headers: leo })).statusCode).toBe(409);
    const msa = multipart({ type: "MSA" }, { name: "msa.txt", content: readFileSync(join(FIX, "msa-vendor-paper.txt")), type: "text/plain" });
    await app.inject({ method: "POST", url: `/api/requests/${id}/documents`, payload: msa.payload, headers: { ...leo, ...msa.headers } });
    expect((await app.inject({ method: "GET", url: `/api/requests/${id}/redline`, headers: dana })).statusCode).toBe(403);
    const res = await app.inject({ method: "GET", url: `/api/requests/${id}/redline`, headers: leo });
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.subarray(0, 2).toString("latin1")).toBe("PK");
    const { default: JSZip } = await import("jszip");
    const xml = await (await JSZip.loadAsync(res.rawPayload)).file("word/document.xml")!.async("string");
    expect(xml).toContain("<w:del ");
    expect(xml).toContain("<w:ins ");
  });
});

describe("pilot readiness", () => {
  it("stores uploads encrypted and serves the original bytes back", async () => {
    const dana = await login("dana@example.com");
    const leo = await login("leo@example.com");
    const { id } = (await app.inject({ method: "POST", url: "/api/requests", payload: { ...intake, vendorName: `Sealed ${Date.now()}` }, headers: dana })).json();
    const content = readFileSync(join(FIX, "msa-balanced.txt"));
    const msa = multipart({ type: "MSA" }, { name: "msa.txt", content, type: "text/plain" });
    const up = (await app.inject({ method: "POST", url: `/api/requests/${id}/documents`, payload: msa.payload, headers: { ...leo, ...msa.headers } })).json();
    const row = await db.document.findUniqueOrThrow({ where: { id: up.id } });
    expect(row.encrypted).toBe(true);
    expect(Buffer.from(row.bytes).includes(content.subarray(0, 40))).toBe(false);
    expect(row.text).not.toContain("Agreement");
    const download = await app.inject({ method: "GET", url: `/api/documents/${up.id}/download`, headers: leo });
    expect(download.rawPayload.equals(content)).toBe(true);
    const text = (await app.inject({ method: "GET", url: `/api/documents/${up.id}/text`, headers: leo })).json();
    expect(text.text).toBe(content.toString("utf8"));
  });

  it("feeds each person their own notifications and clears unread when seen", async () => {
    const dana = await login("dana@example.com");
    const priya = await login("priya@example.com");
    const { id } = (await app.inject({ method: "POST", url: "/api/requests", payload: { ...intake, vendorName: `Notify ${Date.now()}` }, headers: dana })).json();
    await app.inject({ method: "POST", url: `/api/requests/${id}/decision`, payload: { decision: "REJECTED", note: "Duplicate tool" }, headers: priya });
    const feed = (await app.inject({ method: "GET", url: "/api/notifications", headers: dana })).json();
    expect(feed.unread).toBeGreaterThan(0);
    expect(feed.items[0].subject).toMatch(/rejected/);
    await app.inject({ method: "POST", url: "/api/notifications/seen", headers: dana });
    expect((await app.inject({ method: "GET", url: "/api/notifications", headers: dana })).json().unread).toBe(0);
    const procurementFeed = (await app.inject({ method: "GET", url: "/api/notifications", headers: priya })).json();
    expect(procurementFeed.items.some((n: { subject: string }) => n.subject.startsWith("New procurement review"))).toBe(true);
  });

  it("lets only admins requeue a failed message", async () => {
    const row = await db.outbox.create({ data: { channel: "EMAIL", to: "x@example.com", subject: "s", body: "b", attempts: 5, error: "HTTP 500" } });
    const priya = await login("priya@example.com");
    const alex = await login("admin@example.com");
    expect((await app.inject({ method: "POST", url: `/api/outbox/${row.id}/retry`, headers: priya })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: `/api/outbox/${row.id}/retry`, headers: alex })).statusCode).toBe(200);
    expect(await db.outbox.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ attempts: 0, error: null });
    await db.outbox.delete({ where: { id: row.id } });
  });
});

describe("playbook editor", () => {
  type Draft = { clauses: { key: string; suggestion: string; enabled: boolean }[]; limits: Record<string, number | string[]> };
  const draftFrom = (active: Draft): Draft => structuredClone({ clauses: active.clauses, limits: active.limits });

  it("gates edits on role, the gold set and real changes, then reviews new contracts with the published version", async () => {
    const dana = await login("dana@example.com");
    const sam = await login("sam@example.com");
    const leo = await login("leo@example.com");
    expect((await app.inject({ method: "GET", url: "/api/playbook", headers: dana })).statusCode).toBe(403);
    const view = (await app.inject({ method: "GET", url: "/api/playbook", headers: leo })).json();
    expect(view.canEdit).toBe(true);
    expect(view.fields).toHaveLength(14);
    const before: number = view.active.number ?? 0;

    const tighter = draftFrom(view.active);
    tighter.limits.breachNoticeHours = 24;
    expect((await app.inject({ method: "POST", url: "/api/playbook/check", payload: tighter, headers: sam })).statusCode).toBe(403);
    const check = (await app.inject({ method: "POST", url: "/api/playbook/check", payload: tighter, headers: leo })).json();
    expect(check.errors).toEqual([]);
    expect(check.report.passes).toBe(true);
    expect(check.changes).toContainEqual({ docId: "msa-balanced", key: "BREACH_NOTIFICATION", before: "ACCEPTABLE", after: "FALLBACK", gold: "ACCEPTABLE" });

    const inverted = draftFrom(view.active);
    inverted.limits.uptimeMinPercent = 99.99;
    expect((await app.inject({ method: "POST", url: "/api/playbook/check", payload: inverted, headers: leo })).json().errors).toEqual(["Service Levels Minimum Uptime can't exceed Service Levels Preferred Uptime."]);

    const blind = draftFrom(view.active);
    blind.clauses.find((c) => c.key === "INDEMNITY")!.enabled = false;
    const refused = await app.inject({ method: "POST", url: "/api/playbook", payload: { ...blind, note: "Drop indemnity" }, headers: leo });
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error).toMatch(/escalations would be missed/);
    expect((await app.inject({ method: "POST", url: "/api/playbook", payload: { ...draftFrom(view.active), note: "No-op" }, headers: leo })).statusCode).toBe(400);

    const language = draftFrom(view.active);
    language.clauses.find((c) => c.key === "INSURANCE")!.suggestion = "Provider shall carry cyber cover of at least $5,000,000 per claim, naming Customer as additional insured.";
    try {
      const published = await app.inject({ method: "POST", url: "/api/playbook", payload: { ...language, note: "Additional insured" }, headers: leo });
      expect(published.statusCode).toBe(201);
      expect(published.json()).toEqual({ number: before + 1, version: `msa-playbook-v${before + 1}` });
      const history = (await app.inject({ method: "GET", url: "/api/playbook", headers: leo })).json();
      expect(history.versions[0]).toMatchObject({ number: before + 1, note: "Additional insured", publishedBy: "Leo Tran (legal)" });

      const { id } = (await app.inject({ method: "POST", url: "/api/requests", payload: { ...intake, vendorName: `Playbook ${Date.now()}` }, headers: dana })).json();
      const mp = multipart({ type: "MSA" }, { name: "msa-middle.txt", content: readFileSync(join(FIX, "msa-middle.txt")), type: "text/plain" });
      expect((await app.inject({ method: "POST", url: `/api/requests/${id}/documents`, payload: mp.payload, headers: { ...leo, ...mp.headers } })).statusCode).toBe(201);
      const r = (await app.inject({ method: "GET", url: `/api/requests/${id}`, headers: leo })).json();
      expect(r.findings.find((f: { key: string }) => f.key === "INSURANCE").suggestion).toBe(language.clauses.find((c) => c.key === "INSURANCE")!.suggestion);
      expect((await app.inject({ method: "GET", url: `/api/requests/${id}/package`, headers: leo })).json().playbookVersion).toBe(`msa-playbook-v${before + 1}`);
    } finally {
      await db.playbookVersion.deleteMany({ where: { number: { gt: before } } });
    }
  });
});

describe("saved views", () => {
  it("keeps each reviewer's views private and validates their shape", async () => {
    const dana = await login("dana@example.com");
    const leo = await login("leo@example.com");
    const sam = await login("sam@example.com");
    const state = { filter: "attention", sort: "reassessBy", dir: "asc", columns: ["tier", "standing"], query: "" };
    const name = `Due ${Date.now()}`;
    expect((await app.inject({ method: "GET", url: "/api/views?page=vendors", headers: dana })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/api/views", payload: { page: "vendors", name, state: { ...state, extra: 1 } }, headers: leo })).statusCode).toBe(400);
    const created = await app.inject({ method: "POST", url: "/api/views", payload: { page: "vendors", name, state }, headers: leo });
    expect(created.statusCode).toBe(201);
    const { id } = created.json();
    expect((await app.inject({ method: "POST", url: "/api/views", payload: { page: "vendors", name, state }, headers: leo })).statusCode).toBe(409);
    expect((await app.inject({ method: "GET", url: "/api/views?page=vendors", headers: sam })).json()).not.toContainEqual(expect.objectContaining({ id }));
    expect((await app.inject({ method: "PUT", url: `/api/views/${id}`, payload: { state }, headers: sam })).statusCode).toBe(404);
    expect((await app.inject({ method: "DELETE", url: `/api/views/${id}`, headers: sam })).statusCode).toBe(404);
    expect((await app.inject({ method: "PUT", url: `/api/views/${id}`, payload: { state: { ...state, dir: "desc" } }, headers: leo })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/views?page=vendors", headers: leo })).json()).toContainEqual({ id, name, state: { ...state, dir: "desc" } });
    expect((await app.inject({ method: "DELETE", url: `/api/views/${id}`, headers: leo })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/views?page=vendors", headers: leo })).json()).not.toContainEqual(expect.objectContaining({ id }));
  });
});

describe("evidence renewals", () => {
  const DAY = 86_400_000;
  it("asks the vendor before evidence lapses, reminds once per stage, and takes the new file on the closed request", async () => {
    const dana = await login("dana@example.com");
    const name = `Renewal Vendor ${Date.now()}`;
    const contact = `trust-${Date.now()}@renewal.example`;
    const { id } = (await app.inject({ method: "POST", url: "/api/requests", payload: { ...intake, vendorName: name }, headers: dana })).json();
    const start = new Date();
    await db.vendorRequest.update({ where: { id }, data: { status: "APPROVED", closedAt: start } });
    await db.vendorInvite.create({ data: { requestId: id, email: contact, tokenHash: `old-${id}`, expiresAt: new Date(start.getTime() + 30 * DAY) } });
    const soc = await db.document.create({
      data: { requestId: id, type: "SOC2", name: "soc2-2026.pdf", mimeType: "application/pdf", size: 1, sha256: "x", version: 1, text: "", uploadedBy: "seed", expiresAt: new Date(start.getTime() + 45 * DAY) },
    });
    const emails = () => db.outbox.findMany({ where: { to: contact }, orderBy: { createdAt: "asc" } });

    await renewalSweep({ ...ctx, now: () => start });
    await renewalSweep({ ...ctx, now: () => start });
    let renewal = await db.evidenceRenewal.findUniqueOrThrow({ where: { sourceDocumentId: soc.id } });
    expect(renewal).toMatchObject({ stage: 1, email: contact, fulfilledAt: null });
    expect((await emails()).map((m) => m.subject)).toEqual([`${name}: updated SOC 2 report needed by ${soc.expiresAt!.toISOString().slice(0, 10)}`]);

    const later = new Date(start.getTime() + 40 * DAY);
    await renewalSweep({ ...ctx, now: () => later });
    renewal = await db.evidenceRenewal.findUniqueOrThrow({ where: { sourceDocumentId: soc.id } });
    expect(renewal.stage).toBe(3);
    const sent = await emails();
    expect(sent).toHaveLength(2);
    expect(sent[1]!.subject).toContain("reminder");

    const sam = await login("sam@example.com");
    const vendors = (await app.inject({ method: "GET", url: "/api/vendors", headers: sam })).json() as { name: string; renewal: { type: string } | null }[];
    expect(vendors.find((v) => v.name === name)?.renewal?.type).toBe("SOC2");

    const token = /\/portal\/([\w-]+)/.exec(sent[1]!.body)![1]!;
    const portal = (await app.inject({ method: "GET", url: `/api/portal/${token}` })).json();
    expect(portal.renewals.map((r: { type: string }) => r.type)).toEqual(["SOC2"]);
    const msa = multipart({ type: "MSA" }, { name: "msa.txt", content: Buffer.from("Master services agreement"), type: "text/plain" });
    expect((await app.inject({ method: "POST", url: `/api/portal/${token}/documents`, payload: msa.payload, headers: msa.headers })).statusCode).toBe(409);
    const pdf = multipart({ type: "SOC2", expiresAt: "2028-09-30" }, { name: "soc2-2027.pdf", content: readFileSync(join(FIX, "soc2-northwind.pdf")), type: "application/pdf" });
    expect((await app.inject({ method: "POST", url: `/api/portal/${token}/documents`, payload: pdf.payload, headers: pdf.headers })).statusCode).toBe(201);
    renewal = await db.evidenceRenewal.findUniqueOrThrow({ where: { sourceDocumentId: soc.id } });
    expect(renewal.fulfilledAt).not.toBeNull();
    expect((await app.inject({ method: "GET", url: `/api/portal/${token}` })).json().renewals).toEqual([]);
  });
});

describe("outside-in signals", () => {
  it("scans a vendor's domain for reviewers and alerts security when it gets worse", async () => {
    const dana = await login("dana@example.com");
    const sam = await login("sam@example.com");
    const name = `Signal Vendor ${Date.now()}`;
    const { id } = (await app.inject({ method: "POST", url: "/api/requests", payload: { ...intake, vendorName: name, vendorDomain: "signal-vendor.example" }, headers: dana })).json();
    const vendorId = (await db.vendorRequest.findUniqueOrThrow({ where: { id } })).vendorId;

    expect((await app.inject({ method: "POST", url: `/api/vendors/${vendorId}/signals`, headers: dana })).statusCode).toBe(403);
    observed = healthyDomain;
    const first = await app.inject({ method: "POST", url: `/api/vendors/${vendorId}/signals`, headers: sam });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ domain: "signal-vendor.example", status: "PASS", error: null });

    observed = { ...healthyDomain, tlsDaysLeft: -2, dmarcPolicy: null };
    const second = (await app.inject({ method: "POST", url: `/api/vendors/${vendorId}/signals`, headers: sam })).json();
    expect(second.status).toBe("FAIL");
    expect(second.signals.find((s: { key: string }) => s.key === "TLS").detail).toBe("Expired 2 days ago");
    const alert = await db.outbox.findFirst({ where: { subject: `${name}: outside-in signals went from PASS to FAIL` } });
    expect(alert?.body).toContain("No DMARC record");

    expect((await app.inject({ method: "GET", url: `/api/vendors/${vendorId}/signals`, headers: sam })).json().status).toBe("FAIL");
    const row = ((await app.inject({ method: "GET", url: "/api/vendors", headers: sam })).json() as { name: string; signals: { status: string } | null }[]).find((v) => v.name === name);
    expect(row?.signals?.status).toBe("FAIL");
  });

  it("refuses to probe hosts that aren't public domains", async () => {
    for (const host of ["localhost", "169.254.169.254", "db.internal"]) await expect(scanDomain(host)).rejects.toBeInstanceOf(UnscannableDomain);
  });
});

describe("CAIQ import", () => {
  it("maps a vendor's CAIQ onto the portal questionnaire without saving it", async () => {
    const dana = await login("dana@example.com");
    const sam = await login("sam@example.com");
    const { id } = (await app.inject({ method: "POST", url: "/api/requests", payload: { ...intake, vendorName: `Caiq Vendor ${Date.now()}` }, headers: dana })).json();
    const inv = (await app.inject({ method: "POST", url: `/api/requests/${id}/invites`, payload: { email: "sec@caiq.example" }, headers: sam })).json();
    const token = inv.url.split("/portal/")[1];

    const wrong = multipart({}, { name: "caiq.xlsx", content: Buffer.from("PK\x03\x04"), type: "application/octet-stream" });
    expect((await app.inject({ method: "POST", url: `/api/portal/${token}/caiq`, payload: wrong.payload, headers: wrong.headers })).statusCode).toBe(415);
    const empty = multipart({}, { name: "notes.csv", content: Buffer.from("name,value\nfoo,bar"), type: "text/csv" });
    expect((await app.inject({ method: "POST", url: `/api/portal/${token}/caiq`, payload: empty.payload, headers: empty.headers })).statusCode).toBe(422);

    const csv = multipart({}, { name: "caiq.csv", content: readFileSync(join(FIX, "caiq-sample.csv")), type: "text/csv" });
    const res = await app.inject({ method: "POST", url: `/api/portal/${token}/caiq`, payload: csv.payload, headers: csv.headers });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { answers: { controlId: string; answer: string }[]; questionsRead: number };
    expect(body.questionsRead).toBe(8);
    expect(body.answers.find((a) => a.controlId === "MFA")?.answer).toBe("YES");
    expect(await db.questionnaireAnswer.count({ where: { requestId: id } })).toBe(0);
  });
});

describe("evidence reuse", () => {
  it("carries a vendor's current SOC 2 onto its next request but not near-expiry or per-deal documents", async () => {
    const dana = await login("dana@example.com");
    const sam = await login("sam@example.com");
    const name = `Reuse Vendor ${Date.now()}`;
    const first = (await app.inject({ method: "POST", url: "/api/requests", payload: { ...intake, vendorName: name }, headers: dana })).json();
    const later = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
    for (const [type, file, expiresAt] of [["SOC2", "soc2-northwind.pdf", later(300)], ["INSURANCE", "soc2-northwind.pdf", later(10)], ["MSA", "soc2-northwind.pdf", ""]] as const) {
      const mp = multipart(expiresAt ? { type, expiresAt } : { type }, { name: `${type}.pdf`, content: readFileSync(join(FIX, file)), type: "application/pdf" });
      expect((await app.inject({ method: "POST", url: `/api/requests/${first.id}/documents`, payload: mp.payload, headers: { ...sam, ...mp.headers } })).statusCode).toBe(201);
    }

    const second = (await app.inject({ method: "POST", url: "/api/requests", payload: { ...intake, vendorName: name }, headers: dana })).json();
    const view = (await app.inject({ method: "GET", url: `/api/requests/${second.id}`, headers: sam })).json() as { documents: { type: string; uploadedBy: string }[] };
    expect(view.documents.map((d) => d.type)).toEqual(["SOC2"]);
    expect(view.documents[0]!.uploadedBy).toBe(`reused from CS-${String(first.number).padStart(4, "0")}`);
    const download = await app.inject({ method: "GET", url: `/api/documents/${(await db.document.findFirstOrThrow({ where: { requestId: second.id } })).id}/download`, headers: sam });
    expect(download.statusCode).toBe(200);
    expect(download.rawPayload.equals(readFileSync(join(FIX, "soc2-northwind.pdf")))).toBe(true);
  });
});

describe("tenant isolation", () => {
  it("keeps each tenant's requests, vendors, documents and settings to itself", async () => {
    const stamp = Date.now();
    const other = await db.tenant.create({ data: { slug: `globex-${stamp}`, name: "Globex", emailDomains: [`globex-${stamp}.example`] } });
    const outsiderEmail = `admin@globex-${stamp}.example`;
    await db.user.create({ data: { email: outsiderEmail, name: "Gia Globex", role: "ADMIN", tenantId: other.id } });
    const outsider = await login(outsiderEmail);

    const dana = await login("dana@example.com");
    const sam = await login("sam@example.com");
    const name = `Home Vendor ${stamp}`;
    const { id } = (await app.inject({ method: "POST", url: "/api/requests", payload: { ...intake, vendorName: name }, headers: dana })).json();
    const mp = multipart({ type: "SOC2" }, { name: "soc2.pdf", content: readFileSync(join(FIX, "soc2-northwind.pdf")), type: "application/pdf" });
    await app.inject({ method: "POST", url: `/api/requests/${id}/documents`, payload: mp.payload, headers: { ...sam, ...mp.headers } });
    const docId = (await db.document.findFirstOrThrow({ where: { requestId: id } })).id;

    expect((await app.inject({ method: "GET", url: `/api/requests/${id}`, headers: outsider })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/api/documents/${docId}/download`, headers: outsider })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/requests", headers: outsider })).json()).toEqual([]);
    expect((await app.inject({ method: "GET", url: "/api/vendors", headers: outsider })).json()).toEqual([]);
    expect((await app.inject({ method: "GET", url: "/api/metrics", headers: outsider })).statusCode).toBe(200);

    const theirs = (await app.inject({ method: "POST", url: "/api/requests", payload: { ...intake, vendorName: name }, headers: outsider })).json();
    expect(theirs.id).not.toBe(id);
    const homeVendor = await db.vendorRequest.findUniqueOrThrow({ where: { id }, select: { vendorId: true } });
    const otherVendor = await db.vendorRequest.findUniqueOrThrow({ where: { id: theirs.id }, select: { vendorId: true, tenantId: true } });
    expect(otherVendor.tenantId).toBe(other.id);
    expect(otherVendor.vendorId).not.toBe(homeVendor.vendorId);
    expect((await app.inject({ method: "GET", url: `/api/requests/${theirs.id}`, headers: sam })).statusCode).toBe(404);

    const updated = await app.inject({ method: "PUT", url: "/api/tenant", payload: { fastLaneSampleRate: 1 }, headers: outsider });
    expect(updated.json()).toMatchObject({ name: "Globex", fastLaneSampleRate: 1 });
    expect((await app.inject({ method: "GET", url: "/api/tenant", headers: sam })).json()).toMatchObject({ slug: "default", fastLaneSampleRate: null });
    expect((await app.inject({ method: "PUT", url: "/api/tenant", payload: { fastLaneSampleRate: 0 }, headers: sam })).statusCode).toBe(403);
    expect((await app.inject({ method: "PUT", url: "/api/tenant", payload: { plan: "free" }, headers: outsider })).statusCode).toBe(400);
  });
});

describe("peer benchmarks", () => {
  it("pools other tenants' closed cases only when three or more share, and never names them", async () => {
    const stamp = Date.now();
    const closedAt = new Date("2026-06-11T00:00:00Z");
    const peers = [];
    for (const [i, days] of [4, 6, 8].entries()) {
      const tenant = await db.tenant.create({ data: { slug: `peer-${i}-${stamp}`, name: `Peer ${i}` } });
      const vendor = await db.vendor.create({ data: { name: `Peer Vendor ${i}`, tenantId: tenant.id } });
      const requester = await db.user.create({ data: { email: `peer-${i}-${stamp}@peer.example`, name: "Peer", role: "REQUESTER", tenantId: tenant.id } });
      await db.vendorRequest.create({
        data: { tenantId: tenant.id, vendorId: vendor.id, requesterId: requester.id, tier: "STANDARD", policyVersion: "test", reasons: [], reassessMonths: 24, status: "APPROVED", intake: {}, submittedAt: new Date(closedAt.getTime() - days * 86_400_000), closedAt },
      });
      peers.push(tenant.id);
    }
    const sam = await login("sam@example.com");
    const withPeers = (await app.inject({ method: "GET", url: "/api/benchmarks", headers: sam })).json();
    expect(withPeers.sharing).toBe(true);
    expect(withPeers.cycleDaysByTier.STANDARD.peerTenants).toBeGreaterThanOrEqual(3);
    expect(withPeers.cycleDaysByTier.STANDARD.peers).not.toBeNull();
    expect(JSON.stringify(withPeers)).not.toContain("Peer 0");

    await db.tenant.updateMany({ where: { id: { in: peers.slice(1) } }, data: { shareBenchmarks: false } });
    const fewer = (await app.inject({ method: "GET", url: "/api/benchmarks", headers: sam })).json();
    expect(fewer.cycleDaysByTier.STANDARD.peerTenants).toBe(withPeers.cycleDaysByTier.STANDARD.peerTenants - 2);
    await db.tenant.updateMany({ where: { id: { in: peers } }, data: { shareBenchmarks: false } });

    const dana = await login("dana@example.com");
    expect((await app.inject({ method: "GET", url: "/api/benchmarks", headers: dana })).statusCode).toBe(403);
  });
});
