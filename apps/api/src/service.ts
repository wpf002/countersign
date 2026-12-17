import { randomBytes, randomUUID, createHash } from "node:crypto";
import {
  CLAUSE_KEYS,
  CONTROLS,
  aiReviewContract,
  approvalGate,
  buildPackage,
  canComplete,
  classify,
  compareToBaseline,
  cycleBreakdown,
  evaluate,
  mergeFindings,
  requiredControls,
  residualRisk,
  reviewContract,
  reviewSecurity,
  scorePlaybook,
  selectedForSampling,
  vendorPosture,
  type CaseSample,
  type Complete,
  type EvidenceType as CoreEvidence,
  type Finding as CoreFinding,
  type GateFinding,
  type Intake,
  type Label,
  type Outcome as CoreOutcome,
  type ReviewType as CoreReviewType,
  type Tier as CoreTier,
} from "@countersign/core";
import type { Db, Prisma, Role, User } from "./db.js";
import { encryptionKeys, type Env } from "./env.js";
import { encryptBytes, openText, sealText } from "./lib/crypto.js";
import { activePlaybook, goldCorpus } from "./lib/playbook-store.js";
import type { DocumentStore } from "./lib/storage.js";
import type { ScanDomain } from "./lib/domain-scan.js";
import { notify } from "./lib/notify.js";
import { currentTenantId } from "./tenancy.js";
import { reuseVendorEvidence } from "./lib/evidence-reuse.js";

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export interface Ctx {
  db: Db;
  env: Env;
  /** Object storage for document bytes; without it bytes stay encrypted in Postgres. */
  store?: DocumentStore | null;
  complete?: Complete;
  now?: () => Date;
  /** Outside-in domain probe; tests pass a stub so no network is touched. */
  scanDomain?: ScanDomain;
}

const DAY = 86_400_000;
const REVIEWER_ROLES: Role[] = ["PROCUREMENT", "LEGAL", "SECURITY", "PRIVACY", "FINANCE", "EXECUTIVE", "ADMIN"];
export const isReviewer = (u: User) => REVIEWER_ROLES.includes(u.role);
export const now = (ctx: Ctx) => (ctx.now ? ctx.now() : new Date());
export const actorLabel = (u: User | null, fallback = "system") => (u ? `${u.name} (${u.role.toLowerCase()})` : fallback);
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

/** Which finding categories a role may act on. */
function canActOnCategory(u: User, category: string): boolean {
  if (u.role === "ADMIN") return true;
  if (category === "LEGAL") return u.role === "LEGAL";
  if (category === "PRIVACY") return u.role === "PRIVACY" || u.role === "LEGAL";
  if (category === "SECURITY") return u.role === "SECURITY";
  return false;
}
function canActOnTask(u: User, type: string): boolean {
  return u.role === "ADMIN" || u.role === type;
}

const humanTier = (tier: string) => tier.charAt(0) + tier.slice(1).toLowerCase().replace(/_/g, " ");
const dueLabel = (d: Date) => `${d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" })} UTC`;

export async function audit(ctx: Ctx, requestId: string | null, actor: string, action: string, detail?: unknown) {
  await ctx.db.auditLog.create({ data: { requestId, actor, action, detail: (detail ?? undefined) as never, at: now(ctx) } });
}

export async function setTaskStatus(ctx: Ctx, taskId: string, status: "QUEUED" | "ACTIVE" | "WAITING_VENDOR" | "DONE", actor: string, extra: Prisma.ReviewTaskUpdateInput = {}) {
  const t = await ctx.db.reviewTask.findUniqueOrThrow({ where: { id: taskId } });
  if (t.status === status && !Object.keys(extra).length) return t;
  const at = now(ctx);
  const updated = await ctx.db.reviewTask.update({
    where: { id: taskId },
    data: { status, ...(status === "ACTIVE" && !t.startedAt ? { startedAt: at } : {}), ...extra },
  });
  if (t.status !== status) await ctx.db.taskEvent.create({ data: { taskId, requestId: t.requestId, status, at, actor } });
  return updated;
}

/* ------------------------------------------------------------------ requests */

export async function createRequest(ctx: Ctx, user: User, intake: Intake) {
  const decision = classify(intake);
  const at = now(ctx);
  const vendor = await ctx.db.vendor.upsert({
    where: { tenantId_name: { tenantId: currentTenantId(), name: intake.vendorName.trim() } },
    update: intake.vendorDomain ? { domain: intake.vendorDomain } : {},
    create: { name: intake.vendorName.trim(), domain: intake.vendorDomain },
  });
  const req = await ctx.db.vendorRequest.create({
    data: {
      vendorId: vendor.id,
      requesterId: user.id,
      intake: intake as never,
      tier: decision.tier,
      policyVersion: decision.policyVersion,
      reasons: decision.reasons as never,
      requiredEvidence: decision.requiredEvidence,
      reassessMonths: decision.reassessMonths,
      submittedAt: at,
      tasks: {
        create: decision.reviews.map((r) => ({ type: r.type, depth: r.depth, slaDueAt: new Date(at.getTime() + r.slaHours * 3_600_000), createdAt: at })),
      },
    },
    include: { tasks: true },
  });
  const tenant = await ctx.db.tenant.findUniqueOrThrow({ where: { id: req.tenantId }, select: { fastLaneSampleRate: true } });
  const sampled = decision.tier === "FAST_LANE" && selectedForSampling(req.id, tenant.fastLaneSampleRate ?? ctx.env.FAST_LANE_SAMPLE_RATE);
  if (sampled) await ctx.db.vendorRequest.update({ where: { id: req.id }, data: { sampled } });
  await ctx.db.taskEvent.createMany({ data: req.tasks.map((t) => ({ taskId: t.id, requestId: req.id, status: "QUEUED" as const, at, actor: "system" })) });
  await audit(ctx, req.id, actorLabel(user), "request.created", { tier: decision.tier, reasons: decision.reasons, policy: decision.policyVersion });
  const reused = await reuseVendorEvidence(ctx.db, { id: req.id, vendorId: vendor.id }, at);
  if (reused.length) {
    await audit(ctx, req.id, "system", "evidence.reused", { types: reused });
    await analyzeSecurity(ctx, req.id);
  }
  for (const t of req.tasks) {
    await notify(ctx.db, { channel: "SLACK", to: `#vendor-${t.type.toLowerCase()}`, subject: `New ${t.type.toLowerCase()} review: ${vendor.name}`, body: `${reference(req.number)} · ${humanTier(decision.tier)} · Due ${dueLabel(t.slaDueAt)}` });
  }
  return { id: req.id, number: req.number, tier: decision.tier, sampled };
}

export const reference = (n: number) => `CS-${String(n).padStart(4, "0")}`;

export async function loadRequest(ctx: Ctx, user: User, id: string) {
  const r = await ctx.db.vendorRequest.findUnique({
    where: { id },
    include: {
      vendor: true,
      requester: { select: { id: true, name: true, email: true } },
      tasks: { include: { reviewer: { select: { name: true } } }, orderBy: { createdAt: "asc" } },
      documents: { select: { id: true, type: true, name: true, mimeType: true, size: true, sha256: true, version: true, expiresAt: true, uploadedBy: true, fromVendor: true, current: true, createdAt: true }, orderBy: { createdAt: "desc" } },
      findings: { where: { supersededAt: null }, orderBy: [{ category: "asc" }, { createdAt: "asc" }] },
      answers: true,
      infoRequests: { orderBy: { createdAt: "desc" } },
      exceptions: { orderBy: { createdAt: "desc" } },
      invites: { select: { id: true, email: true, expiresAt: true, revokedAt: true, lastUsedAt: true, createdAt: true } },
      audit: { orderBy: { at: "desc" }, take: 100 },
      events: { orderBy: { at: "asc" } },
    },
  });
  if (!r) throw new HttpError(404, "Request not found");
  if (!isReviewer(user) && r.requesterId !== user.id) throw new HttpError(404, "Request not found");
  const findings = gateFindings(r.findings);
  const gate = approvalGate(
    r.tasks.map((t) => ({ type: t.type, status: t.status, decision: t.decision })),
    findings,
  );
  const cycle = cycleBreakdown({ submittedAt: r.submittedAt, closedAt: r.closedAt, now: now(ctx), events: r.events.map((e) => ({ taskId: e.taskId, at: e.at, status: e.status })), deferredTaskIds: r.tasks.filter((t) => t.type === "EXECUTIVE").map((t) => t.id) });
  const missingEvidence = missingEvidenceFor(r.requiredEvidence as CoreEvidence[], r.documents.filter((d) => d.current), r.answers.length);
  const controls = requiredControls(r.tier as CoreTier).map((c) => ({ id: c.id, question: c.question }));
  const risk = residualRisk(r.tier as CoreTier, findings, r.exceptions.length);
  return { ...r, reference: reference(r.number), gate, cycle, missingEvidence, controls, residualRisk: risk };
}

function gateFindings(rows: { key: string; title: string; outcome: string; reviewerOutcome: string | null; severity: string; status: string }[]) {
  return rows.map((f) => ({ key: f.key, title: f.title, outcome: (f.reviewerOutcome ?? f.outcome) as CoreOutcome, severity: f.severity as CoreFinding["severity"], status: f.status as GateFinding["status"] }));
}

function missingEvidenceFor(required: CoreEvidence[], docs: { type: string; expiresAt: Date | null }[], answerCount: number): CoreEvidence[] {
  return required.filter((t) => {
    if (t === "QUESTIONNAIRE" && answerCount > 0) return false;
    if (t === "SOC2") return !docs.some((d) => d.type === "SOC2" || d.type === "ISO27001");
    return !docs.some((d) => d.type === t);
  });
}

export async function listRequests(ctx: Ctx, user: User) {
  const rows = await ctx.db.vendorRequest.findMany({
    where: isReviewer(user) ? {} : { requesterId: user.id },
    include: { vendor: true, tasks: true, findings: { where: { supersededAt: null, status: "OPEN" }, select: { outcome: true, reviewerOutcome: true } }, events: true },
    orderBy: { submittedAt: "desc" },
    take: 200,
  });
  return rows.map((r) => {
    const c = cycleBreakdown({ submittedAt: r.submittedAt, closedAt: r.closedAt, now: now(ctx), events: r.events.map((e) => ({ taskId: e.taskId, at: e.at, status: e.status })), deferredTaskIds: r.tasks.filter((t) => t.type === "EXECUTIVE").map((t) => t.id) });
    return {
      id: r.id,
      reference: reference(r.number),
      vendor: r.vendor.name,
      service: (r.intake as unknown as Intake).serviceDescription,
      tier: r.tier,
      status: r.status,
      submittedAt: r.submittedAt,
      closedAt: r.closedAt,
      elapsedDays: c.elapsedMs / DAY,
      vendorWaitDays: c.buckets.VENDOR_WAIT / DAY,
      tasks: r.tasks.map((t) => ({ type: t.type, status: t.status, decision: t.decision, overdue: t.status !== "DONE" && t.slaDueAt < now(ctx) })),
      openEscalations: r.findings.filter((f) => (f.reviewerOutcome ?? f.outcome) === "ESCALATE").length,
    };
  });
}

export async function listVendors(ctx: Ctx, user: User) {
  if (!isReviewer(user)) throw new HttpError(403, "Reviewers only");
  const vendors = await ctx.db.vendor.findMany({
    include: {
      requests: {
        select: {
          id: true,
          number: true,
          tier: true,
          status: true,
          submittedAt: true,
          closedAt: true,
          reassessMonths: true,
          exceptions: { select: { expiresAt: true } },
          documents: { where: { current: true, expiresAt: { not: null } }, select: { expiresAt: true } },
          renewals: { where: { fulfilledAt: null }, select: { type: true, requestedAt: true }, orderBy: { expiresAt: "asc" }, take: 1 },
          findings: { where: { supersededAt: null }, select: { key: true, title: true, outcome: true, reviewerOutcome: true, severity: true, status: true } },
        },
      },
      scans: { select: { status: true, scannedAt: true }, orderBy: { scannedAt: "desc" }, take: 1 },
    },
    orderBy: { name: "asc" },
  });
  return vendors.flatMap((v) => {
    const posture = vendorPosture(
      v.requests.map((r) => ({
        status: r.status,
        submittedAt: r.submittedAt,
        closedAt: r.closedAt,
        reassessMonths: r.reassessMonths,
        exceptionExpiries: r.exceptions.map((e) => e.expiresAt),
        evidenceExpiries: r.documents.flatMap((d) => (d.expiresAt ? [d.expiresAt] : [])),
      })),
      now(ctx),
    );
    const latest = [...v.requests].sort((a, b) => b.submittedAt.getTime() - a.submittedAt.getTime())[0];
    if (!posture || !latest) return [];
    return [
      {
        id: v.id,
        name: v.name,
        domain: v.domain,
        requestCount: v.requests.length,
        latest: { id: latest.id, reference: reference(latest.number), tier: latest.tier, status: latest.status, closedAt: latest.closedAt },
        standing: posture.standing,
        reassessBy: posture.reassessBy,
        daysUntilReassess: posture.daysUntilReassess,
        nextEvidenceExpiry: posture.nextEvidenceExpiry,
        renewal: latest.renewals[0] ?? null,
        signals: v.scans[0] ?? null,
        residualRisk: residualRisk(latest.tier as CoreTier, gateFindings(latest.findings), latest.exceptions.length),
      },
    ];
  });
}

export async function queueFor(ctx: Ctx, user: User) {
  if (!isReviewer(user)) throw new HttpError(403, "Reviewers only");
  const types = user.role === "ADMIN" ? undefined : [user.role as CoreReviewType];
  const tasks = await ctx.db.reviewTask.findMany({
    where: { status: { not: "DONE" }, ...(types ? { type: { in: types } } : {}), request: { status: "IN_REVIEW" } },
    include: { request: { include: { vendor: true, findings: { where: { supersededAt: null, status: "OPEN" }, select: { category: true, outcome: true } } } } },
    orderBy: { slaDueAt: "asc" },
  });
  return tasks.map((t) => ({
    id: t.id,
    type: t.type,
    status: t.status,
    depth: t.depth,
    slaDueAt: t.slaDueAt,
    overdue: t.slaDueAt < now(ctx),
    requestId: t.requestId,
    reference: reference(t.request.number),
    vendor: t.request.vendor.name,
    tier: t.request.tier,
    openFindings: t.request.findings.length,
    sampled: t.request.sampled,
  }));
}

/* ------------------------------------------------------------------ tasks */

export async function transitionTask(ctx: Ctx, user: User, taskId: string, action: { kind: "start" } | { kind: "complete"; decision: "APPROVED" | "APPROVED_WITH_CONDITIONS" | "REJECTED"; note?: string; minutes?: number } | { kind: "reopen" }) {
  const task = await ctx.db.reviewTask.findUnique({ where: { id: taskId }, include: { request: { include: { tasks: true } } } });
  if (!task) throw new HttpError(404, "Task not found");
  if (!canActOnTask(user, task.type)) throw new HttpError(403, `Only ${task.type.toLowerCase()} reviewers can act on this task`);
  if (task.request.status !== "IN_REVIEW") throw new HttpError(409, "Request is closed");
  const who = actorLabel(user);

  if (action.kind === "start") {
    if (task.status === "DONE") throw new HttpError(409, "Task is done; reopen it first");
    await setTaskStatus(ctx, taskId, "ACTIVE", who, { reviewer: { connect: { id: user.id } } });
  } else if (action.kind === "reopen") {
    await setTaskStatus(ctx, taskId, "QUEUED", who, { decision: null, completedAt: null });
  } else {
    const gateCheck = canComplete(task.type, task.request.tasks.map((t) => ({ type: t.type, status: t.status, decision: t.decision })));
    if (!gateCheck.ok) throw new HttpError(409, gateCheck.reason ?? "Can't complete yet");
    if (action.decision !== "APPROVED" && !action.note?.trim()) throw new HttpError(400, "A note is required for conditional approval or rejection");
    await setTaskStatus(ctx, taskId, "DONE", who, {
      decision: action.decision,
      note: action.note?.trim() || null,
      minutes: action.minutes ?? null,
      completedAt: now(ctx),
      reviewer: { connect: { id: user.id } },
    });
  }
  await audit(ctx, task.requestId, who, `task.${action.kind}`, { type: task.type, ...("decision" in action ? { decision: action.decision, note: action.note } : {}) });

  if (action.kind === "complete") {
    const fresh = await ctx.db.vendorRequest.findUniqueOrThrow({ where: { id: task.requestId }, include: { tasks: true, findings: { where: { supersededAt: null } }, vendor: true } });
    const gate = approvalGate(fresh.tasks.map((t) => ({ type: t.type, status: t.status, decision: t.decision })), fresh.findings.map((f) => ({ key: f.key, title: f.title, outcome: (f.reviewerOutcome ?? f.outcome) as CoreOutcome, severity: f.severity, status: f.status })));
    if (gate.ready) await notify(ctx.db, { channel: "SLACK", to: "#vendor-procurement", subject: `Ready for final approval: ${fresh.vendor.name}`, body: `${reference(fresh.number)} cleared every review.` });
  }
}

/* ------------------------------------------------------------------ vendor loop */

export async function askVendor(ctx: Ctx, user: User, requestId: string, taskType: CoreReviewType, message: string) {
  const task = await ctx.db.reviewTask.findUnique({ where: { requestId_type: { requestId, type: taskType } }, include: { request: { include: { invites: true, vendor: true } } } });
  if (!task) throw new HttpError(404, "No such review on this request");
  if (!canActOnTask(user, taskType)) throw new HttpError(403, "Not your review");
  const ir = await ctx.db.infoRequest.create({ data: { requestId, taskType, message, askedBy: actorLabel(user), createdAt: now(ctx) } });
  await setTaskStatus(ctx, task.id, "WAITING_VENDOR", actorLabel(user));
  await audit(ctx, requestId, actorLabel(user), "vendor.asked", { taskType, message });
  const invite = task.request.invites.find((i) => !i.revokedAt && i.expiresAt > now(ctx));
  if (invite) await notify(ctx.db, { channel: "EMAIL", to: invite.email, subject: `Question about your ${task.request.vendor.name} review`, body: message });
  return ir;
}

async function releaseVendorWait(ctx: Ctx, requestId: string, types: CoreReviewType[], actor: string) {
  const waiting = await ctx.db.reviewTask.findMany({ where: { requestId, status: "WAITING_VENDOR", type: { in: types } } });
  for (const t of waiting) {
    const open = await ctx.db.infoRequest.count({ where: { requestId, taskType: t.type, respondedAt: null } });
    if (!open) await setTaskStatus(ctx, t.id, "QUEUED", actor);
  }
}

export async function createInvite(ctx: Ctx, user: User, requestId: string, email: string) {
  if (!isReviewer(user)) throw new HttpError(403, "Reviewers only");
  const r = await ctx.db.vendorRequest.findUnique({ where: { id: requestId }, include: { vendor: true } });
  if (!r) throw new HttpError(404, "Request not found");
  const url = await issueInvite(ctx, requestId, email);
  await notify(ctx.db, { channel: "EMAIL", to: email, subject: `${r.vendor.name}: documents needed for vendor review`, body: `Upload your security documents and answer a short questionnaire here: ${url}\nThis link expires in 30 days.` });
  await audit(ctx, requestId, actorLabel(user), "invite.created", { email });
  return { url, expiresInDays: INVITE_DAYS };
}

const INVITE_DAYS = 30;

/** Creates a portal link for the vendor contact; only the hash of the token is stored. */
export async function issueInvite(ctx: Ctx, requestId: string, email: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await ctx.db.vendorInvite.create({ data: { requestId, email, tokenHash: hashToken(token), expiresAt: new Date(now(ctx).getTime() + INVITE_DAYS * DAY) } });
  return `${ctx.env.WEB_ORIGIN}/portal/${token}`;
}

/** Tenant a portal token belongs to, or null for an unknown token. Runs before any tenant is set. */
export async function tenantForToken(ctx: Ctx, token: string): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) return null;
  const invite = await ctx.db.vendorInvite.findUnique({ where: { tokenHash: hashToken(token) }, select: { request: { select: { tenantId: true } } } });
  return invite?.request.tenantId ?? null;
}

export async function resolveInvite(ctx: Ctx, token: string) {
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) throw new HttpError(404, "Link not found");
  const inv = await ctx.db.vendorInvite.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!inv || inv.revokedAt || inv.expiresAt < now(ctx)) throw new HttpError(404, "This link has expired or been revoked");
  await ctx.db.vendorInvite.update({ where: { id: inv.id }, data: { lastUsedAt: now(ctx) } });
  return inv;
}

export async function portalView(ctx: Ctx, token: string) {
  const inv = await resolveInvite(ctx, token);
  const r = await ctx.db.vendorRequest.findUniqueOrThrow({
    where: { id: inv.requestId },
    include: { vendor: true, tenant: { select: { sigLiteMapping: true } }, documents: { where: { fromVendor: true }, select: { id: true, type: true, name: true, version: true, createdAt: true, current: true }, orderBy: { createdAt: "desc" } }, answers: true, infoRequests: { orderBy: { createdAt: "desc" } } },
  });
  const allDocs = await ctx.db.document.findMany({ where: { requestId: r.id, current: true }, select: { type: true, expiresAt: true } });
  const renewals = await ctx.db.evidenceRenewal.findMany({ where: { requestId: r.id, fulfilledAt: null }, select: { type: true, expiresAt: true }, orderBy: { expiresAt: "asc" } });
  const missing = missingEvidenceFor(r.requiredEvidence as CoreEvidence[], allDocs, r.answers.length);
  return {
    vendor: r.vendor.name,
    reference: reference(r.number),
    status: r.status,
    email: inv.email,
    requiredEvidence: r.requiredEvidence.map((t) => ({ type: t, received: !missing.includes(t as CoreEvidence) })),
    controls: requiredControls(r.tier as CoreTier).map((c) => ({ id: c.id, question: c.question })),
    answers: r.answers.map((a) => ({ controlId: a.controlId, answer: a.answer, comment: a.comment })),
    documents: r.documents,
    renewals,
    sigLiteImport: r.tenant.sigLiteMapping !== null,
    questions: r.infoRequests.map((q) => ({ id: q.id, topic: q.taskType, message: q.message, response: q.response, createdAt: q.createdAt, respondedAt: q.respondedAt })),
  };
}

export async function vendorAnswerQuestion(ctx: Ctx, token: string, questionId: string, response: string) {
  const inv = await resolveInvite(ctx, token);
  const q = await ctx.db.infoRequest.findFirst({ where: { id: questionId, requestId: inv.requestId } });
  if (!q) throw new HttpError(404, "Question not found");
  await ctx.db.infoRequest.update({ where: { id: q.id }, data: { response, respondedAt: now(ctx) } });
  await audit(ctx, inv.requestId, `vendor <${inv.email}>`, "vendor.answered", { questionId });
  await releaseVendorWait(ctx, inv.requestId, [q.taskType], `vendor <${inv.email}>`);
}

/* ------------------------------------------------------------------ documents + analysis */

const SECURITY_TYPES = ["SOC2", "ISO27001", "QUESTIONNAIRE", "PENTEST", "INSURANCE", "BCP", "BRIDGE_LETTER"];

export async function addDocument(
  ctx: Ctx,
  opts: { requestId: string; type: CoreEvidence; name: string; mimeType: string; bytes: Buffer; text: string; ocr?: boolean; sha256: string; expiresAt: Date | null; uploadedBy: string; fromVendor: boolean },
) {
  const r = await ctx.db.vendorRequest.findUnique({ where: { id: opts.requestId } });
  if (!r) throw new HttpError(404, "Request not found");
  const renewal = r.status === "IN_REVIEW" ? null : await ctx.db.evidenceRenewal.findFirst({ where: { requestId: opts.requestId, type: opts.type, fulfilledAt: null } });
  if (r.status !== "IN_REVIEW" && !renewal) throw new HttpError(409, "Request is closed");
  if (!opts.text.trim()) throw new HttpError(422, "No text could be read from that file. Upload a text-based PDF or DOCX.");
  const prev = await ctx.db.document.aggregate({ where: { requestId: opts.requestId, type: opts.type }, _max: { version: true } });
  const storageKey = ctx.store ? `documents/${opts.requestId}/${randomUUID()}` : null;
  if (ctx.store && storageKey) await ctx.store.put(storageKey, opts.bytes, opts.mimeType);
  const key = ctx.env.FILE_ENCRYPTION_KEY;
  const doc = await ctx.db
    .$transaction([
      ctx.db.document.updateMany({ where: { requestId: opts.requestId, type: opts.type }, data: { current: false } }),
      ctx.db.document.create({
        data: {
          requestId: opts.requestId,
          type: opts.type,
          name: opts.name.slice(0, 200),
          mimeType: opts.mimeType,
          size: opts.bytes.length,
          sha256: opts.sha256,
          version: (prev._max.version ?? 0) + 1,
          bytes: storageKey ? null : new Uint8Array(encryptBytes(opts.bytes, key)),
          storageKey,
          text: sealText(opts.text, key),
          ocr: opts.ocr ?? false,
          encrypted: true,
          expiresAt: opts.expiresAt,
          uploadedBy: opts.uploadedBy,
          fromVendor: opts.fromVendor,
          createdAt: now(ctx),
        },
      }),
    ])
    .then(([, created]) => created)
    .catch(async (e: unknown) => {
      if (ctx.store && storageKey) await ctx.store.remove(storageKey);
      throw e;
    });
  await audit(ctx, opts.requestId, opts.uploadedBy, "document.uploaded", { type: opts.type, name: doc.name, version: doc.version, sha256: doc.sha256, ocr: doc.ocr });

  if (renewal) {
    await ctx.db.evidenceRenewal.update({ where: { id: renewal.id }, data: { fulfilledAt: now(ctx), renewedDocumentId: doc.id } });
    await notify(ctx.db, { channel: "SLACK", to: "#vendor-security", subject: `Renewed ${opts.type} received`, body: `${reference(r.number)}: ${doc.name} replaces the expiring document. Security findings were re-run.` });
    await audit(ctx, opts.requestId, opts.uploadedBy, "renewal.fulfilled", { type: opts.type, documentId: doc.id });
  }
  if (opts.type === "MSA") await analyzeContract(ctx, doc.id);
  if (SECURITY_TYPES.includes(opts.type)) await analyzeSecurity(ctx, opts.requestId);
  if (opts.fromVendor) {
    const types: CoreReviewType[] = opts.type === "MSA" ? ["LEGAL"] : opts.type === "DPA" ? ["PRIVACY", "LEGAL"] : ["SECURITY"];
    await ctx.db.infoRequest.updateMany({ where: { requestId: opts.requestId, taskType: { in: types }, respondedAt: null }, data: { response: `Uploaded ${doc.name}`, respondedAt: now(ctx) } });
    await releaseVendorWait(ctx, opts.requestId, types, opts.uploadedBy);
  }
  return { id: doc.id, version: doc.version };
}

/**
 * Upserts machine findings by key. Unchanged keys keep their reviewer status; keys that
 * vanish (e.g. a new contract version fixed the clause) are superseded and auto-resolved.
 */
async function syncFindings(ctx: Ctx, requestId: string, categories: string[], sources: ("RULE" | "AI")[], documentId: string | null, fresh: CoreFinding[]) {
  const existing = await ctx.db.finding.findMany({ where: { requestId, category: { in: categories }, source: { in: sources }, supersededAt: null } });
  const byKey = new Map(existing.map((f) => [f.key, f]));
  const at = now(ctx);
  const seen = new Set<string>();
  for (const f of fresh) {
    seen.add(f.key);
    const old = byKey.get(f.key);
    const data = { outcome: f.outcome, severity: f.severity, rationale: f.rationale, citation: (f.citation ?? undefined) as never, suggestion: f.suggestion ?? null, confidence: f.confidence, title: f.title, category: f.category, documentId };
    if (old && old.outcome === f.outcome) {
      await ctx.db.finding.update({ where: { id: old.id }, data });
    } else {
      if (old) await ctx.db.finding.update({ where: { id: old.id }, data: { supersededAt: at, ...(old.status === "OPEN" ? { status: "RESOLVED", resolutionNote: `Superseded: outcome changed to ${f.outcome} on new evidence`, resolvedBy: "system", resolvedAt: at } : {}) } });
      await ctx.db.finding.create({ data: { requestId, key: f.key, source: f.source, ...data, createdAt: at } });
    }
  }
  for (const old of existing) {
    if (seen.has(old.key)) continue;
    await ctx.db.finding.update({ where: { id: old.id }, data: { supersededAt: at, ...(old.status === "OPEN" ? { status: "RESOLVED", resolutionNote: "No longer present after new evidence", resolvedBy: "system", resolvedAt: at } : {}) } });
  }
}

export async function analyzeContract(ctx: Ctx, documentId: string) {
  const doc = await ctx.db.document.findUniqueOrThrow({ where: { id: documentId }, include: { request: { include: { vendor: true } } } });
  const intake = doc.request.intake as unknown as Intake;
  const reviewCtx = {
    tier: doc.request.tier as CoreTier,
    personalData: intake.dataTypes.some((d) => ["PERSONAL", "SENSITIVE_PERSONAL", "CUSTOMER"].includes(d)),
    vendorTerms: [doc.request.vendor.name.split(/\s+/)[0] ?? ""],
  };
  const text = openText(doc, encryptionKeys(ctx.env));
  const playbook = await activePlaybook(ctx.db);
  const rules = reviewContract(text, reviewCtx, playbook);
  await ctx.db.document.update({ where: { id: doc.id }, data: { playbookVersion: playbook.version } });
  await syncFindings(ctx, doc.requestId, ["LEGAL", "PRIVACY"], ["RULE"], doc.id, rules);
  if (ctx.complete) {
    // AI runs after the response; rule findings are already in place.
    const complete = ctx.complete;
    void (async () => {
      try {
        const ai = await aiReviewContract(text, reviewCtx, complete, playbook);
        const extra = mergeFindings(rules, ai.findings).filter((f) => f.source === "AI");
        await syncFindings(ctx, doc.requestId, ["LEGAL", "PRIVACY"], ["AI"], doc.id, extra);
        await audit(ctx, doc.requestId, "ai", "ai.contract_reviewed", { kept: extra.length, dropped: ai.dropped });
      } catch (e) {
        await audit(ctx, doc.requestId, "ai", "ai.failed", { error: (e as Error).message.slice(0, 300) });
      }
    })();
  }
}

export async function analyzeSecurity(ctx: Ctx, requestId: string) {
  const r = await ctx.db.vendorRequest.findUniqueOrThrow({ where: { id: requestId }, include: { documents: { where: { current: true } }, answers: true } });
  const evidence = r.documents.map((d) => ({ type: d.type as CoreEvidence, name: d.name, text: openText(d, encryptionKeys(ctx.env)), expiresAt: d.expiresAt?.toISOString() ?? null }));
  if (r.answers.length && !evidence.some((e) => e.type === "QUESTIONNAIRE")) evidence.push({ type: "QUESTIONNAIRE", name: "Portal answers", text: "", expiresAt: null });
  const res = reviewSecurity({
    tier: r.tier as CoreTier,
    evidence,
    requiredEvidence: r.requiredEvidence as CoreEvidence[],
    answers: r.answers.map((a) => ({ controlId: a.controlId, answer: a.answer, comment: a.comment ?? undefined })),
    asOf: now(ctx).toISOString().slice(0, 10),
  });
  const soc = r.documents.find((d) => d.type === "SOC2");
  await syncFindings(ctx, requestId, ["SECURITY"], ["RULE"], soc?.id ?? null, res.findings);
  return res;
}

export async function saveAnswers(ctx: Ctx, requestId: string, answers: { controlId: string; answer: "YES" | "NO" | "PARTIAL" | "NA"; comment?: string }[], actor: string) {
  const valid = new Set(CONTROLS.map((c) => c.id));
  for (const a of answers) {
    if (!valid.has(a.controlId)) throw new HttpError(400, `Unknown control ${a.controlId}`);
    await ctx.db.questionnaireAnswer.upsert({
      where: { requestId_controlId: { requestId, controlId: a.controlId } },
      update: { answer: a.answer, comment: a.comment?.slice(0, 1000) ?? null },
      create: { requestId, controlId: a.controlId, answer: a.answer, comment: a.comment?.slice(0, 1000) ?? null },
    });
  }
  await audit(ctx, requestId, actor, "questionnaire.saved", { count: answers.length });
  await analyzeSecurity(ctx, requestId);
}

/* ------------------------------------------------------------------ findings + exceptions */

export async function actOnFinding(ctx: Ctx, user: User, findingId: string, body: { action: "ACCEPT" | "RESOLVE" | "RECLASSIFY" | "REOPEN"; note?: string; outcome?: CoreOutcome }) {
  const f = await ctx.db.finding.findUnique({ where: { id: findingId }, include: { request: true } });
  if (!f || f.supersededAt) throw new HttpError(404, "Finding not found");
  if (!canActOnCategory(user, f.category)) throw new HttpError(403, `Only ${f.category.toLowerCase()} reviewers can act on this finding`);
  if (f.request.status !== "IN_REVIEW") throw new HttpError(409, "Request is closed");
  const note = body.note?.trim();
  const eff = f.reviewerOutcome ?? f.outcome;
  let data: Prisma.FindingUpdateInput;
  switch (body.action) {
    case "ACCEPT":
      if (eff === "ESCALATE" && !note) throw new HttpError(400, "Accepting an escalation needs a rationale");
      data = { status: "ACCEPTED", resolutionNote: note ?? null };
      break;
    case "RESOLVE":
      if (!note) throw new HttpError(400, "Say how it was resolved");
      data = { status: "RESOLVED", resolutionNote: note };
      break;
    case "RECLASSIFY":
      if (!body.outcome || !note) throw new HttpError(400, "New outcome and rationale required");
      data = { reviewerOutcome: body.outcome, status: body.outcome === "ESCALATE" ? "OPEN" : "OVERRIDDEN", resolutionNote: note };
      break;
    case "REOPEN":
      data = { status: "OPEN", reviewerOutcome: null, resolutionNote: null, resolvedBy: null, resolvedAt: null };
      break;
  }
  if (body.action !== "REOPEN") data = { ...data, resolvedBy: actorLabel(user), resolvedAt: now(ctx) };
  await ctx.db.finding.update({ where: { id: f.id }, data });
  await audit(ctx, f.requestId, actorLabel(user), `finding.${body.action.toLowerCase()}`, { key: f.key, from: eff, to: body.outcome, note });
}

export async function addHumanFinding(ctx: Ctx, user: User, requestId: string, body: { category: "LEGAL" | "SECURITY" | "PRIVACY"; title: string; outcome: CoreOutcome; severity: "INFO" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL"; rationale: string; key?: string }) {
  if (!canActOnCategory(user, body.category)) throw new HttpError(403, "Not your category");
  const r = await ctx.db.vendorRequest.findUnique({ where: { id: requestId } });
  if (!r) throw new HttpError(404, "Request not found");
  const key = body.key && CLAUSE_KEYS.includes(body.key) ? body.key : `HUMAN:${Date.now()}`;
  const f = await ctx.db.finding.create({ data: { requestId, key, category: body.category, title: body.title, outcome: body.outcome, severity: body.severity, rationale: body.rationale, source: "HUMAN", confidence: 1, resolvedBy: actorLabel(user), createdAt: now(ctx) } });
  await audit(ctx, requestId, actorLabel(user), "finding.added", { key, outcome: body.outcome });
  return f;
}

export async function createException(ctx: Ctx, user: User, requestId: string, body: { findingId?: string; title: string; rationale: string; compensatingControls: string; expiresAt: string }) {
  const expires = new Date(body.expiresAt);
  if (Number.isNaN(expires.getTime()) || expires <= now(ctx)) throw new HttpError(400, "Expiry must be in the future");
  if (expires.getTime() - now(ctx).getTime() > 366 * DAY) throw new HttpError(400, "Exceptions can't run longer than 12 months");
  let finding = null;
  if (body.findingId) {
    finding = await ctx.db.finding.findFirst({ where: { id: body.findingId, requestId, supersededAt: null } });
    if (!finding) throw new HttpError(404, "Finding not found");
    const exec = user.role === "EXECUTIVE" || user.role === "ADMIN";
    if (finding.severity === "CRITICAL" && !exec) throw new HttpError(403, "Critical findings need executive risk acceptance");
    if (!exec && !canActOnCategory(user, finding.category)) throw new HttpError(403, "Not your category");
  } else if (!(user.role === "EXECUTIVE" || user.role === "ADMIN")) {
    throw new HttpError(403, "Only executives can grant request-level exceptions");
  }
  const ex = await ctx.db.riskException.create({ data: { requestId, findingId: finding?.id ?? null, title: body.title, rationale: body.rationale, compensatingControls: body.compensatingControls, expiresAt: expires, approvedBy: actorLabel(user), createdAt: now(ctx) } });
  if (finding) await ctx.db.finding.update({ where: { id: finding.id }, data: { status: "EXCEPTION", resolutionNote: `Exception until ${expires.toISOString().slice(0, 10)}: ${body.rationale}`, resolvedBy: actorLabel(user), resolvedAt: now(ctx) } });
  await audit(ctx, requestId, actorLabel(user), "exception.created", { title: body.title, expiresAt: body.expiresAt, findingId: body.findingId });
  return ex;
}

/* ------------------------------------------------------------------ decision + package */

export async function decide(ctx: Ctx, user: User, requestId: string, body: { decision: "APPROVED" | "REJECTED"; note?: string }) {
  if (!["PROCUREMENT", "EXECUTIVE", "ADMIN"].includes(user.role)) throw new HttpError(403, "Procurement or executive only");
  const r = await loadRequest(ctx, user, requestId);
  if (r.status !== "IN_REVIEW") throw new HttpError(409, "Already decided");
  if (body.decision === "APPROVED" && !r.gate.ready) throw new HttpError(409, `Not ready: ${r.gate.blockers.join("; ")}`);
  if (body.decision === "REJECTED" && !body.note?.trim()) throw new HttpError(400, "Say why it's rejected");
  const at = now(ctx);
  // any task still open is closed out so the event log ends cleanly
  for (const t of r.tasks.filter((t) => t.status !== "DONE")) await setTaskStatus(ctx, t.id, "DONE", actorLabel(user));
  await ctx.db.vendorRequest.update({ where: { id: requestId }, data: { status: body.decision, closedAt: at, decidedById: user.id, decisionNote: body.note?.trim() || null } });
  await audit(ctx, requestId, actorLabel(user), `request.${body.decision.toLowerCase()}`, { note: body.note });
  await notify(ctx.db, { channel: "EMAIL", to: r.requester.email, subject: `${r.vendor.name} ${body.decision === "APPROVED" ? "approved" : "rejected"}`, body: body.note ?? `${r.reference} is approved. You can start using ${r.vendor.name}.` });
  if (r.zipRequestId) await notify(ctx.db, { channel: "ZIP", to: r.zipRequestId, subject: `Countersign ${r.reference}: ${body.decision === "APPROVED" ? "Approved" : "Rejected"}`, body: body.note?.trim() || `${r.vendor.name} is approved.` });
  if (body.decision === "APPROVED") await notify(ctx.db, { channel: "TICKET", to: "PROC", subject: `Onboard vendor ${r.vendor.name}`, body: `${r.reference} approved`, payload: await ticketPayload(ctx, user, requestId) });
}

/** The playbook the request's current contract was reviewed with, or the one in force if none was. */
export async function contractPlaybookVersion(ctx: Ctx, requestId: string): Promise<string> {
  const msa = await ctx.db.document.findFirst({ where: { requestId, type: "MSA", current: true, playbookVersion: { not: null } }, select: { playbookVersion: true } });
  return msa?.playbookVersion ?? (await activePlaybook(ctx.db)).version;
}

export async function approvalPackage(ctx: Ctx, user: User, requestId: string) {
  const r = await loadRequest(ctx, user, requestId);
  const decidedBy = r.decidedById ? await ctx.db.user.findUnique({ where: { id: r.decidedById } }) : null;
  const docs = await ctx.db.document.findMany({ where: { requestId, current: true }, select: { type: true, name: true, version: true, sha256: true, expiresAt: true } });
  return buildPackage({
    caseId: r.id,
    reference: r.reference,
    intake: r.intake as unknown as Intake,
    requester: r.requester.name,
    tier: r.tier as CoreTier,
    policyVersion: r.policyVersion,
    playbookVersion: await contractPlaybookVersion(ctx, requestId),
    reasons: r.reasons as never,
    sampledForSecondReview: r.sampled,
    reviews: r.tasks.map((t) => ({ type: t.type as CoreReviewType, reviewer: t.reviewer?.name ?? null, decision: t.decision, note: t.note, completedAt: t.completedAt?.toISOString() ?? null, minutes: t.minutes })),
    findings: r.findings.map((f) => ({ key: f.key, title: f.title, outcome: (f.reviewerOutcome ?? f.outcome) as CoreOutcome, severity: f.severity, status: f.status, category: f.category, rationale: f.rationale, resolutionNote: f.resolutionNote, quote: (f.citation as { quote?: string } | null)?.quote ?? null, source: f.source })),
    exceptions: r.exceptions.map((e) => ({ title: e.title, rationale: e.rationale, compensatingControls: e.compensatingControls, approvedBy: e.approvedBy, expiresAt: e.expiresAt.toISOString() })),
    evidence: docs.map((d) => ({ type: d.type, name: d.name, version: d.version, sha256: d.sha256, expiresAt: d.expiresAt?.toISOString() ?? null })),
    decision: { status: r.status === "APPROVED" || r.status === "REJECTED" ? r.status : "PENDING", by: decidedBy?.name ?? null, at: r.closedAt?.toISOString() ?? null },
    reassessMonths: r.reassessMonths,
    cycle: {
      elapsedDays: r.cycle.elapsedMs / DAY,
      activeDays: r.cycle.buckets.ACTIVE_REVIEW / DAY,
      queueDays: r.cycle.buckets.INTERNAL_QUEUE / DAY,
      vendorWaitDays: r.cycle.buckets.VENDOR_WAIT / DAY,
      approvalQueueDays: r.cycle.buckets.APPROVAL_QUEUE / DAY,
    },
  }, now(ctx));
}

export async function ticketPayload(ctx: Ctx, user: User, requestId: string) {
  const p = await approvalPackage(ctx, user, requestId);
  return {
    fields: {
      project: { key: "PROC" },
      issuetype: { name: "Task" },
      summary: `Onboard ${p.intake.vendorName} (${p.reference})`,
      labels: ["countersign", p.tier.toLowerCase(), `risk-${p.residualRisk.toLowerCase()}`],
      description: `Tier: ${p.tier}\nResidual risk: ${p.residualRisk}\nReassess by: ${p.reassessBy ?? "n/a"}\nExceptions: ${p.exceptions.length}\nOpen escalations: ${p.summary.openEscalations}`,
    },
    countersign: { requestId, reference: p.reference },
  };
}

/* ------------------------------------------------------------------ metrics + eval */

export async function metrics(ctx: Ctx) {
  const reqs = await ctx.db.vendorRequest.findMany({ include: { events: true, tasks: true, infoRequests: true } });
  const live: CaseSample[] = [];
  const open: { reference: string; tier: string; ageDays: number }[] = [];
  const totals = { INTERNAL_QUEUE: 0, ACTIVE_REVIEW: 0, VENDOR_WAIT: 0, APPROVAL_QUEUE: 0 };
  for (const r of reqs) {
    const c = cycleBreakdown({ submittedAt: r.submittedAt, closedAt: r.closedAt, now: now(ctx), events: r.events.map((e) => ({ taskId: e.taskId, at: e.at, status: e.status })), deferredTaskIds: r.tasks.filter((t) => t.type === "EXECUTIVE").map((t) => t.id) });
    for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] += c.buckets[k];
    if (r.status === "APPROVED" || r.status === "REJECTED") {
      const mins = r.tasks.reduce((a, t) => a + (t.minutes ?? 0), 0);
      live.push({ tier: r.tier as CoreTier, elapsedDays: c.elapsedMs / DAY, vendorWaitDays: c.buckets.VENDOR_WAIT / DAY, reviewerMinutes: r.tasks.some((t) => t.minutes != null) ? mins : undefined, clarificationRounds: r.infoRequests.length });
    } else if (r.status === "IN_REVIEW") open.push({ reference: reference(r.number), tier: r.tier, ageDays: c.elapsedMs / DAY });
  }
  const baselineRows = await ctx.db.baselineCase.findMany();
  const baseline: CaseSample[] = baselineRows.map((b) => ({ tier: b.tier as CoreTier, elapsedDays: (b.closedAt.getTime() - b.submittedAt.getTime()) / DAY, vendorWaitDays: b.vendorWaitDays ?? undefined, reviewerMinutes: b.reviewerMinutes ?? undefined, clarificationRounds: b.clarificationRounds ?? undefined }));
  const totalMs = Object.values(totals).reduce((a, b) => a + b, 0);
  const vendorShare = totalMs ? totals.VENDOR_WAIT / totalMs : null;
  const fastShare = reqs.length ? reqs.filter((r) => r.tier === "FAST_LANE").length / reqs.length : null;
  const overdue = await ctx.db.reviewTask.count({ where: { status: { in: ["QUEUED", "ACTIVE"] }, slaDueAt: { lt: now(ctx) }, request: { status: "IN_REVIEW" } } });
  return {
    comparison: compareToBaseline(baseline, live),
    buckets: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, v / DAY])),
    vendorWaitShare: vendorShare,
    fastLaneShare: fastShare,
    open: open.sort((a, b) => b.ageDays - a.ageDays),
    overdueTasks: overdue,
    counts: { total: reqs.length, closed: live.length, baseline: baseline.length },
    killCriteria: {
      vendorWaitOver60: vendorShare != null ? vendorShare > 0.6 : null,
      fastLaneUnder30: fastShare != null ? fastShare < 0.3 : null,
    },
  };
}

export async function evalReport(ctx: Ctx) {
  // 1) Offline gold set (fixtures; replace with design-partner labels in the pilot)
  const corpus = goldCorpus(ctx.env);
  const offline = corpus.length ? scorePlaybook(await activePlaybook(ctx.db), corpus).report : null;

  // 2) Shadow/live: reviewer judgments on machine findings are the labels
  const fs = await ctx.db.finding.findMany({ where: { OR: [{ status: { not: "OPEN" } }, { reviewerOutcome: { not: null } }, { source: "HUMAN" }], NOT: { resolvedBy: "system" } } });
  const machine = fs.filter((f) => f.source !== "HUMAN");
  const g: Label[] = [];
  const p: Label[] = [];
  for (const f of machine) {
    g.push({ docId: f.requestId, key: f.key, outcome: f.reviewerOutcome ?? f.outcome });
    p.push({ docId: f.requestId, key: f.key, outcome: f.outcome });
  }
  for (const f of fs.filter((x) => x.source === "HUMAN")) g.push({ docId: f.requestId, key: f.key, outcome: f.outcome });
  const live = g.length ? evaluate(p, g) : null;
  const reviewed = machine.length;
  const agreed = machine.filter((f) => !f.reviewerOutcome).length;
  return {
    offline,
    live,
    acceptance: { reviewed, agreed, rate: reviewed ? agreed / reviewed : null, target: 0.7 },
    missedByMachine: fs.filter((f) => f.source === "HUMAN").length,
  };
}

/* ------------------------------------------------------------------ SLA sweep */

export async function slaSweep(ctx: Ctx) {
  const at = now(ctx);
  const due = await ctx.db.reviewTask.findMany({
    where: { status: { in: ["QUEUED", "ACTIVE"] }, slaDueAt: { lt: at }, request: { status: "IN_REVIEW" }, OR: [{ lastReminderAt: null }, { lastReminderAt: { lt: new Date(at.getTime() - DAY) } }] },
    include: { request: { include: { vendor: true } } },
  });
  for (const t of due) {
    const hours = Math.round((at.getTime() - t.slaDueAt.getTime()) / 3_600_000);
    await notify(ctx.db, { channel: "SLACK", to: `#vendor-${t.type.toLowerCase()}`, subject: `Overdue: ${t.request.vendor.name} ${t.type.toLowerCase()} review`, body: `${reference(t.request.number)} is ${hours}h past SLA.` });
    await ctx.db.reviewTask.update({ where: { id: t.id }, data: { lastReminderAt: at } });
  }
  return due.length;
}

/* ------------------------------------------------------------------ baseline import */

export async function importBaseline(ctx: Ctx, csv: string, source: string) {
  const lines = csv.trim().split(/\r?\n/);
  const header = (lines.shift() ?? "").split(",").map((h) => h.trim().toLowerCase());
  const need = ["reference", "vendor", "tier", "submitted_at", "closed_at"];
  for (const n of need) if (!header.includes(n)) throw new HttpError(400, `CSV needs columns: ${need.join(", ")}`);
  let n = 0;
  for (const line of lines) {
    if (!line.trim()) continue;
    const cells = line.split(",").map((c) => c.trim());
    const row = Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ""]));
    const tier = row.tier?.toUpperCase();
    if (!["FAST_LANE", "STANDARD", "ELEVATED"].includes(tier ?? "")) throw new HttpError(400, `Bad tier on ${row.reference}`);
    const submittedAt = new Date(row.submitted_at!);
    const closedAt = new Date(row.closed_at!);
    if (Number.isNaN(submittedAt.getTime()) || Number.isNaN(closedAt.getTime()) || closedAt < submittedAt) throw new HttpError(400, `Bad dates on ${row.reference}`);
    const num = (v?: string) => (v ? Number(v) : null);
    const data = { vendorName: row.vendor!, tier: tier as CoreTier, submittedAt, closedAt, vendorWaitDays: num(row.vendor_wait_days), reviewerMinutes: num(row.reviewer_minutes), clarificationRounds: num(row.clarification_rounds), source };
    await ctx.db.baselineCase.upsert({ where: { tenantId_reference: { tenantId: currentTenantId(), reference: row.reference! } }, update: data, create: { reference: row.reference!, ...data } });
    n++;
  }
  return n;
}
