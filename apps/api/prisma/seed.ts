/**
 * Demo seed. Wipes the database, then drives realistic cases through the real service
 * layer on a simulated clock, so every cycle-time number comes from actual task events.
 * Baseline cases are synthetic (fixtures/baseline-sample.csv); replace with the design
 * partner's 20-30 historical approvals for the pilot.
 */
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { CONTROLS, parseCsv, readSigMapping, type Intake } from "@countersign/core";
import { createDb, type User } from "../src/db.js";
import { loadEnv } from "../src/env.js";
import { sha256 } from "../src/lib/extract.js";
import { documentStoreFromEnv } from "../src/lib/storage.js";
import { renewalSweep } from "../src/renewals.js";
import * as svc from "../src/service.js";
import { asSystem, asTenant } from "../src/tenancy.js";

const env = loadEnv();
const db = createDb(env.DATABASE_URL);
const FIX = join(dirname(fileURLToPath(import.meta.url)), "../../../fixtures");
const fx = (f: string) => readFileSync(join(FIX, f), "utf8");

// the scripted cases below span ~343 simulated hours; start early enough to end just before now
let clock = new Date(Date.now() - 346 * 3_600_000);
const ctx: svc.Ctx = { db, env: { ...env, SLACK_WEBHOOK_URL: undefined, FAST_LANE_SAMPLE_RATE: 0 }, now: () => clock, store: documentStoreFromEnv(env) };
/** Pinecrest's insurance lapses inside the renewal window, so the demo shows a renewal request. */
const INSURANCE_DAYS_LEFT = 40;
const advance = (hours: number) => {
  clock = new Date(clock.getTime() + hours * 3_600_000);
};

/** Created by the tenants migration; the demo organization lives here. */
const DEFAULT_TENANT = "default";

async function wipe() {
  await db.$executeRawUnsafe(
    `TRUNCATE "AuditLog","Outbox","RiskException","InfoRequest","VendorInvite","QuestionnaireAnswer","Finding","Document","TaskEvent","ReviewTask","VendorRequest","Vendor","BaselineCase","Integration","User" RESTART IDENTITY CASCADE`,
  );
  await asSystem(async () => {
    await db.playbookVersion.deleteMany({ where: { tenantId: { not: DEFAULT_TENANT } } });
    await db.tenant.deleteMany({ where: { id: { not: DEFAULT_TENANT } } });
  });
}

const PEOPLE = [
  { email: "dana@example.com", name: "Dana Reyes", role: "REQUESTER" },
  { email: "priya@example.com", name: "Priya Shah", role: "PROCUREMENT" },
  { email: "leo@example.com", name: "Leo Tran", role: "LEGAL" },
  { email: "sam@example.com", name: "Sam Okafor", role: "SECURITY" },
  { email: "mara@example.com", name: "Mara Lind", role: "PRIVACY" },
  { email: "jon@example.com", name: "Jon Bell", role: "FINANCE" },
  { email: "eve@example.com", name: "Eve Castillo", role: "EXECUTIVE" },
  { email: "admin@example.com", name: "Alex Admin", role: "ADMIN" },
] as const;

async function upload(requestId: string, type: "MSA" | "SOC2" | "DPA" | "PENTEST" | "INSURANCE" | "BCP", file: string, by: string, fromVendor: boolean, expiresAt: Date | null = null) {
  const text = fx(file);
  const bytes = Buffer.from(text);
  return svc.addDocument(ctx, { requestId, type, name: file, mimeType: "text/plain", bytes, text, sha256: sha256(bytes), expiresAt, uploadedBy: by, fromVendor });
}

async function taskId(requestId: string, type: string) {
  return (await db.reviewTask.findFirstOrThrow({ where: { requestId, type: type as never } })).id;
}

async function main() {
  await wipe();
  const u: Record<string, User> = {};
  for (const p of PEOPLE) u[p.role] = await db.user.create({ data: p });
  const baselineCount = await svc.importBaseline(ctx, fx("baseline-sample.csv"), "synthetic-demo");
  const sigMapping = readSigMapping(parseCsv(fx("sig-lite-mapping-sample.csv")), CONTROLS.map((c) => c.id)).mapping;
  await db.tenant.update({ where: { id: DEFAULT_TENANT }, data: { sigLiteMapping: sigMapping } });

  const intake = (o: Partial<Intake> & Pick<Intake, "vendorName" | "serviceDescription">): Intake => ({
    businessJustification: "Team needs this to hit Q1 goals; current workaround is spreadsheets.",
    category: "SAAS",
    annualSpendUsd: 12_000,
    dataTypes: ["INTERNAL"],
    access: "SSO_USER",
    criticality: "LOW",
    usesVendorPaper: false,
    offshoreDataProcessing: false,
    ...o,
  });

  // ---------- 1. Orchard Print: Fast Lane, procurement only, closed same day
  const orchard = await svc.createRequest(ctx, u.REQUESTER!, intake({ vendorName: "Orchard Print Co", serviceDescription: "Office printing and business cards", category: "PROFESSIONAL_SERVICES", annualSpendUsd: 4_000, dataTypes: ["NONE"], access: "NONE" }));
  advance(2);
  await svc.transitionTask(ctx, u.PROCUREMENT!, await taskId(orchard.id, "PROCUREMENT"), { kind: "start" });
  advance(0.3);
  await svc.transitionTask(ctx, u.PROCUREMENT!, await taskId(orchard.id, "PROCUREMENT"), { kind: "complete", decision: "APPROVED", minutes: 10 });
  advance(1);
  await svc.decide(ctx, u.PROCUREMENT!, orchard.id, { decision: "APPROVED" });

  // ---------- 2. Pinecrest Whiteboard: Fast Lane with light security, closed in ~1 day
  advance(20);
  const pine = await svc.createRequest(ctx, u.REQUESTER!, intake({ vendorName: "Pinecrest Whiteboard", serviceDescription: "Collaborative whiteboard for design sprints", annualSpendUsd: 9_600 }));
  advance(3);
  const pineInv = await svc.createInvite(ctx, u.SECURITY!, pine.id, "security@pinecrest.example");
  advance(6);
  await svc.saveAnswers(ctx, pine.id, [
    { controlId: "MFA", answer: "YES" },
    { controlId: "SSO", answer: "YES" },
    { controlId: "ENCRYPTION_TRANSIT", answer: "YES" },
  ], "vendor <security@pinecrest.example>");
  void pineInv;
  await upload(pine.id, "INSURANCE", "insurance-pinecrest.txt", "vendor <security@pinecrest.example>", true, new Date(Date.now() + INSURANCE_DAYS_LEFT * 86_400_000));
  advance(2);
  await svc.transitionTask(ctx, u.PROCUREMENT!, await taskId(pine.id, "PROCUREMENT"), { kind: "start" });
  await svc.transitionTask(ctx, u.SECURITY!, await taskId(pine.id, "SECURITY"), { kind: "start" });
  advance(0.5);
  await svc.transitionTask(ctx, u.PROCUREMENT!, await taskId(pine.id, "PROCUREMENT"), { kind: "complete", decision: "APPROVED", minutes: 8 });
  await svc.transitionTask(ctx, u.SECURITY!, await taskId(pine.id, "SECURITY"), { kind: "complete", decision: "APPROVED", minutes: 12 });
  advance(4);
  await svc.decide(ctx, u.PROCUREMENT!, pine.id, { decision: "APPROVED" });

  // ---------- 3. Northwind Analytics: Standard, personal data, closed in ~9 days with a vendor round-trip
  advance(30);
  const north = await svc.createRequest(ctx, u.REQUESTER!, intake({ vendorName: "Northwind Analytics", vendorDomain: "northwind.example", serviceDescription: "Product analytics on customer usage events", annualSpendUsd: 38_000, dataTypes: ["PERSONAL"], access: "API_INTEGRATION", criticality: "MEDIUM" }));
  advance(5);
  await svc.createInvite(ctx, u.SECURITY!, north.id, "trust@northwind.example");
  await upload(north.id, "MSA", "msa-balanced.txt", "Leo Tran (legal)", false);
  advance(18);
  await svc.transitionTask(ctx, u.LEGAL!, await taskId(north.id, "LEGAL"), { kind: "start" });
  await svc.transitionTask(ctx, u.PROCUREMENT!, await taskId(north.id, "PROCUREMENT"), { kind: "start" });
  advance(1);
  await svc.transitionTask(ctx, u.LEGAL!, await taskId(north.id, "LEGAL"), { kind: "complete", decision: "APPROVED", minutes: 35, note: "Our paper, no deviations." });
  await svc.transitionTask(ctx, u.PROCUREMENT!, await taskId(north.id, "PROCUREMENT"), { kind: "complete", decision: "APPROVED", minutes: 15 });
  advance(3);
  await svc.transitionTask(ctx, u.SECURITY!, await taskId(north.id, "SECURITY"), { kind: "start" });
  await svc.askVendor(ctx, u.SECURITY!, north.id, "SECURITY", "Please upload your current SOC 2 Type II and complete the questionnaire.");
  await svc.askVendor(ctx, u.PRIVACY!, north.id, "PRIVACY", "Please send your signed DPA and subprocessor list.");
  advance(60);
  await upload(north.id, "SOC2", "soc2-northwind.txt", "vendor <trust@northwind.example>", true, new Date(clock.getTime() + 300 * 86_400_000));
  await upload(north.id, "DPA", "msa-balanced.txt", "vendor <trust@northwind.example>", true);
  await svc.saveAnswers(ctx, north.id, ["MFA", "SSO", "ENCRYPTION_TRANSIT", "ENCRYPTION_REST", "ACCESS_REVIEWS", "VULN_MGMT", "PENTEST", "LOGGING", "IR_PLAN", "SDLC", "BACKGROUND_CHECKS", "DATA_DELETION", "SUBPROCESSOR_LIST"].map((c) => ({ controlId: c, answer: "YES" as const })), "vendor <trust@northwind.example>");
  advance(26);
  await svc.transitionTask(ctx, u.SECURITY!, await taskId(north.id, "SECURITY"), { kind: "start" });
  await svc.transitionTask(ctx, u.PRIVACY!, await taskId(north.id, "PRIVACY"), { kind: "start" });
  advance(1.5);
  const nf = await db.finding.findMany({ where: { requestId: north.id, supersededAt: null, status: "OPEN", outcome: { not: "ACCEPTABLE" } } });
  for (const f of nf) {
    if (f.key === "CONTRADICTION:ACCESS_REVIEWS") await svc.actOnFinding(ctx, u.SECURITY!, f.id, { action: "RECLASSIFY", outcome: "FALLBACK", note: "One late review out of four. Not a contradiction worth blocking on; vendor confirmed new tooling." });
    else if (f.category === "SECURITY") await svc.actOnFinding(ctx, u.SECURITY!, f.id, { action: "ACCEPT", note: "Low impact for this use case." });
  }
  await svc.transitionTask(ctx, u.SECURITY!, await taskId(north.id, "SECURITY"), { kind: "complete", decision: "APPROVED_WITH_CONDITIONS", minutes: 70, note: "Request bridge letter at next renewal." });
  await svc.transitionTask(ctx, u.PRIVACY!, await taskId(north.id, "PRIVACY"), { kind: "complete", decision: "APPROVED", minutes: 25 });
  advance(20);
  await svc.decide(ctx, u.PROCUREMENT!, north.id, { decision: "APPROVED" });

  // ---------- 4. Lumora Cloud: Elevated, vendor paper, many escalations, waiting on vendor (open)
  advance(48);
  const lumora = await svc.createRequest(ctx, u.REQUESTER!, intake({ vendorName: "Lumora Cloud", vendorDomain: "lumora.example", serviceDescription: "Customer support AI that reads ticket history", businessJustification: "Support backlog is up 40%; Lumora drafts first replies from ticket history.", annualSpendUsd: 140_000, dataTypes: ["CUSTOMER", "PERSONAL"], access: "API_INTEGRATION", criticality: "MEDIUM", usesVendorPaper: true, offshoreDataProcessing: true }));
  advance(4);
  await svc.createInvite(ctx, u.LEGAL!, lumora.id, "legal@lumora.example");
  await upload(lumora.id, "MSA", "msa-vendor-paper.txt", "vendor <legal@lumora.example>", true);
  await upload(lumora.id, "SOC2", "soc2-lumora.txt", "vendor <legal@lumora.example>", true);
  advance(16);
  await svc.transitionTask(ctx, u.LEGAL!, await taskId(lumora.id, "LEGAL"), { kind: "start" });
  advance(2);
  const lf = await db.finding.findMany({ where: { requestId: lumora.id, supersededAt: null, category: "LEGAL" } });
  const gov = lf.find((f) => f.key === "GOVERNING_LAW");
  if (gov) await svc.actOnFinding(ctx, u.LEGAL!, gov.id, { action: "ACCEPT", note: "UK law acceptable if liability and data terms get fixed." });
  await svc.askVendor(ctx, u.LEGAL!, lumora.id, "LEGAL", "We can't sign with a 3-month cap, training on our data, or unilateral amendments. Redline attached in email; please send a revised MSA.");
  advance(6);
  await svc.transitionTask(ctx, u.SECURITY!, await taskId(lumora.id, "SECURITY"), { kind: "start" });
  await svc.askVendor(ctx, u.SECURITY!, lumora.id, "SECURITY", "Your SOC 2 is a qualified Type I from March 2025. Do you have a current Type II, a pen test summary and your BCP?");
  advance(30);

  // ---------- 5. Brightline HR: Standard, our playbook flags fallbacks, legal active now (open)
  const bright = await svc.createRequest(ctx, u.REQUESTER!, intake({ vendorName: "Brightline HR Software", serviceDescription: "Performance review cycles for 400 employees", annualSpendUsd: 46_000, dataTypes: ["PERSONAL"], access: "SSO_USER", criticality: "MEDIUM", usesVendorPaper: true }));
  advance(3);
  await upload(bright.id, "MSA", "msa-middle.txt", "Dana Reyes (requester)", false);
  advance(20);
  await svc.transitionTask(ctx, u.LEGAL!, await taskId(bright.id, "LEGAL"), { kind: "start" });
  await svc.transitionTask(ctx, u.PROCUREMENT!, await taskId(bright.id, "PROCUREMENT"), { kind: "start" });
  advance(1);
  await svc.transitionTask(ctx, u.PROCUREMENT!, await taskId(bright.id, "PROCUREMENT"), { kind: "complete", decision: "APPROVED", minutes: 12 });
  advance(10);

  // ---------- 6. Marigold Surveys: Fast Lane just submitted (open)
  await svc.createRequest(ctx, u.REQUESTER!, intake({ vendorName: "Marigold Surveys", serviceDescription: "Internal pulse surveys", annualSpendUsd: 6_000 }));

  const renewals = await renewalSweep(ctx);
  console.log(`Seeded ${PEOPLE.length} users, ${baselineCount} baseline cases, 6 requests. Renewals sent: ${renewals}. Clock ended at ${clock.toISOString()}.`);
}

asTenant(DEFAULT_TENANT, main)
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
