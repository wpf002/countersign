import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { ACCESS_LEVELS, CATEGORIES, CONTROLS, CRITICALITIES, DATA_CLASSES, EVIDENCE_TYPES, PLAYBOOK, REVIEW_TYPES, classify, packageMarkdown } from "@countersign/core";
import { z } from "zod";
import type { Db, User } from "./db.js";
import type { Env } from "./env.js";
import { MAX_UPLOAD_BYTES, extractText, mimeFor, sha256, sniff } from "./lib/extract.js";
import * as lifecycle from "./lifecycle.js";
import * as svc from "./service.js";

declare module "fastify" {
  interface FastifyRequest {
    user: User | null;
  }
}

const SESSION_COOKIE = "cs_session";
const SESSION_HOURS = 12;

const intakeSchema = z.object({
  vendorName: z.string().trim().min(2).max(120),
  vendorDomain: z.string().trim().max(200).optional().transform((v) => v || undefined),
  serviceDescription: z.string().trim().min(3).max(500),
  businessJustification: z.string().trim().min(10).max(2000),
  category: z.enum(CATEGORIES),
  annualSpendUsd: z.coerce.number().min(0).max(1e9),
  dataTypes: z.array(z.enum(DATA_CLASSES)).max(6),
  access: z.enum(ACCESS_LEVELS),
  criticality: z.enum(CRITICALITIES),
  usesVendorPaper: z.boolean(),
  offshoreDataProcessing: z.boolean(),
  existingAlternative: z.boolean().optional(),
});

const answersSchema = z.object({
  answers: z.array(z.object({ controlId: z.string().max(40), answer: z.enum(["YES", "NO", "PARTIAL", "NA"]), comment: z.string().max(1000).optional() })).max(CONTROLS.length),
});

export interface AppOptions {
  db: Db;
  env: Env;
  complete?: svc.Ctx["complete"];
  now?: () => Date;
  logger?: boolean;
}

export async function buildApp(opts: AppOptions) {
  const app = Fastify({ logger: opts.logger ?? false, trustProxy: true, bodyLimit: 1024 * 1024 });
  const ctx: svc.Ctx = { db: opts.db, env: opts.env, complete: opts.complete, now: opts.now };
  const prod = opts.env.NODE_ENV === "production";

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cookie, { secret: opts.env.SESSION_SECRET });
  await app.register(multipart, { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5 } });
  await app.register(rateLimit, { global: true, max: 300, timeWindow: "1 minute" });

  app.decorateRequest("user", null);

  // CSRF: cookies are SameSite=Lax, and state-changing requests must come from our web origin.
  app.addHook("onRequest", async (req, reply) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return;
    const origin = req.headers.origin;
    if (origin && origin !== opts.env.WEB_ORIGIN) return reply.code(403).send({ error: "Bad origin" });
  });

  app.addHook("onRequest", async (req) => {
    const raw = req.cookies[SESSION_COOKIE];
    if (!raw) return;
    const un = req.unsignCookie(raw);
    if (!un.valid || !un.value) return;
    const [userId, issued] = un.value.split(".");
    if (!userId || !issued || Date.now() - Number(issued) > SESSION_HOURS * 3_600_000) return;
    req.user = await opts.db.user.findUnique({ where: { id: userId } });
  });

  app.setErrorHandler((err: Error & { statusCode?: number; validation?: unknown }, req, reply) => {
    if (err instanceof svc.HttpError) return reply.code(err.status).send({ error: err.message });
    if (err instanceof z.ZodError) return reply.code(400).send({ error: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: err.message });
    req.log.error(err);
    return reply.code(500).send({ error: "Something went wrong" });
  });

  const auth = (req: FastifyRequest): User => {
    if (!req.user) throw new svc.HttpError(401, "Sign in first");
    return req.user;
  };
  const idParam = (req: FastifyRequest) => z.object({ id: z.string().min(1).max(40) }).parse(req.params).id;

  /* ---------------------------------------------------------------- auth */
  // Demo sign-in: pick a seeded user. Swap for SSO (SAML/OIDC) before real data goes in.
  app.get("/api/auth/users", async () => opts.db.user.findMany({ select: { id: true, name: true, email: true, role: true }, orderBy: { role: "asc" } }));
  app.post("/api/auth/login", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const { email } = z.object({ email: z.string().email() }).parse(req.body);
    const user = await opts.db.user.findUnique({ where: { email } });
    if (!user) throw new svc.HttpError(401, "Unknown user");
    reply.setCookie(SESSION_COOKIE, `${user.id}.${Date.now()}`, { signed: true, httpOnly: true, sameSite: "lax", secure: prod, path: "/", maxAge: SESSION_HOURS * 3600 });
    return { id: user.id, name: user.name, role: user.role };
  });
  app.post("/api/auth/logout", async (_req, reply) => {
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  });
  // 200 with null when signed out, so the web app can check the session without an error
  app.get("/api/auth/me", async (req) => {
    const u = req.user;
    return u ? { id: u.id, name: u.name, email: u.email, role: u.role } : null;
  });

  /* ---------------------------------------------------------------- reference data */
  app.get("/api/meta", async () => ({ dataClasses: DATA_CLASSES, access: ACCESS_LEVELS, criticality: CRITICALITIES, categories: CATEGORIES, evidenceTypes: EVIDENCE_TYPES, reviewTypes: REVIEW_TYPES, controls: CONTROLS.map((c) => ({ id: c.id, question: c.question, requiredFrom: c.requiredFrom })), playbook: PLAYBOOK }));
  app.post("/api/triage/preview", async (req) => {
    auth(req);
    return classify(intakeSchema.parse(req.body));
  });

  /* ---------------------------------------------------------------- requests */
  app.post("/api/requests", async (req, reply) => {
    const u = auth(req);
    const out = await svc.createRequest(ctx, u, intakeSchema.parse(req.body));
    return reply.code(201).send(out);
  });
  app.get("/api/requests", async (req) => svc.listRequests(ctx, auth(req)));
  app.get("/api/requests/:id", async (req) => {
    const u = auth(req);
    const r = await svc.loadRequest(ctx, u, idParam(req));
    // requesters see status, not internal review detail
    if (!svc.isReviewer(u)) return { ...r, findings: [], audit: [], exceptions: [], infoRequests: [], invites: [] };
    return r;
  });
  app.get("/api/queue", async (req) => svc.queueFor(ctx, auth(req)));
  app.get("/api/vendors", async (req) => svc.listVendors(ctx, auth(req)));
  app.get("/api/vendors/export", async (req, reply) => {
    const csv = await lifecycle.vendorsCsv(ctx, auth(req));
    reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", 'attachment; filename="vendors.csv"');
    return csv;
  });
  app.post("/api/vendors/:id/reassess", async (req, reply) => reply.code(201).send(await lifecycle.startReassessment(ctx, auth(req), idParam(req))));

  app.post("/api/tasks/:id/start", async (req) => {
    await svc.transitionTask(ctx, auth(req), idParam(req), { kind: "start" });
    return { ok: true };
  });
  app.post("/api/tasks/:id/reopen", async (req) => {
    await svc.transitionTask(ctx, auth(req), idParam(req), { kind: "reopen" });
    return { ok: true };
  });
  app.post("/api/tasks/:id/complete", async (req) => {
    const b = z.object({ decision: z.enum(["APPROVED", "APPROVED_WITH_CONDITIONS", "REJECTED"]), note: z.string().max(2000).optional(), minutes: z.coerce.number().int().min(0).max(10_000).optional() }).parse(req.body);
    await svc.transitionTask(ctx, auth(req), idParam(req), { kind: "complete", ...b });
    return { ok: true };
  });

  app.post("/api/requests/:id/ask-vendor", async (req) => {
    const b = z.object({ taskType: z.enum(REVIEW_TYPES), message: z.string().trim().min(5).max(2000) }).parse(req.body);
    return svc.askVendor(ctx, auth(req), idParam(req), b.taskType, b.message);
  });
  app.post("/api/requests/:id/invites", async (req) => {
    const b = z.object({ email: z.string().email() }).parse(req.body);
    return svc.createInvite(ctx, auth(req), idParam(req), b.email);
  });
  app.put("/api/requests/:id/answers", async (req) => {
    const u = auth(req);
    if (!["SECURITY", "ADMIN"].includes(u.role)) throw new svc.HttpError(403, "Security reviewers only");
    await svc.saveAnswers(ctx, idParam(req), answersSchema.parse(req.body).answers, `${u.name} (security)`);
    return { ok: true };
  });

  const upload = async (req: FastifyRequest, requestId: string, uploadedBy: string, fromVendor: boolean) => {
    const file = await req.file();
    if (!file) throw new svc.HttpError(400, "No file");
    const fields = file.fields as Record<string, { value?: string } | undefined>;
    const type = z.enum(EVIDENCE_TYPES).parse(fields.type?.value);
    const expiresRaw = fields.expiresAt?.value;
    const expiresAt = expiresRaw ? new Date(expiresRaw) : null;
    if (expiresAt && Number.isNaN(expiresAt.getTime())) throw new svc.HttpError(400, "Bad expiry date");
    const bytes = await file.toBuffer();
    if (file.file.truncated) throw new svc.HttpError(413, "File too large (15 MB max)");
    const kind = sniff(bytes, file.filename);
    if (!kind) throw new svc.HttpError(415, "Upload a PDF, DOCX, TXT or MD file");
    const text = await extractText(bytes, kind).catch(() => {
      throw new svc.HttpError(422, "Couldn't read that file");
    });
    return svc.addDocument(ctx, { requestId, type, name: file.filename.replace(/[^\w.\- ()]/g, "_"), mimeType: mimeFor(kind), bytes, text: text.slice(0, 2_000_000), sha256: sha256(bytes), expiresAt, uploadedBy, fromVendor });
  };

  app.post("/api/requests/:id/documents", async (req, reply) => {
    const u = auth(req);
    const id = idParam(req);
    if (!svc.isReviewer(u)) {
      const r = await opts.db.vendorRequest.findUnique({ where: { id } });
      if (!r || r.requesterId !== u.id) throw new svc.HttpError(404, "Request not found");
    }
    return reply.code(201).send(await upload(req, id, `${u.name} (${u.role.toLowerCase()})`, false));
  });
  app.get("/api/documents/:id/download", async (req, reply) => {
    const u = auth(req);
    const d = await opts.db.document.findUnique({ where: { id: idParam(req) }, include: { request: true } });
    if (!d || (!svc.isReviewer(u) && d.request.requesterId !== u.id)) throw new svc.HttpError(404, "Not found");
    reply.header("content-type", d.mimeType).header("content-disposition", `attachment; filename="${d.name.replace(/"/g, "")}"`).header("x-content-type-options", "nosniff");
    return reply.send(Buffer.from(d.bytes));
  });
  app.get("/api/documents/:id/text", async (req) => {
    const u = auth(req);
    if (!svc.isReviewer(u)) throw new svc.HttpError(403, "Reviewers only");
    const d = await opts.db.document.findUnique({ where: { id: idParam(req) }, select: { id: true, name: true, type: true, version: true, text: true } });
    if (!d) throw new svc.HttpError(404, "Not found");
    return d;
  });

  app.post("/api/findings/:id", async (req) => {
    const b = z.object({ action: z.enum(["ACCEPT", "RESOLVE", "RECLASSIFY", "REOPEN"]), note: z.string().max(2000).optional(), outcome: z.enum(["ACCEPTABLE", "FALLBACK", "ESCALATE"]).optional() }).parse(req.body);
    await svc.actOnFinding(ctx, auth(req), idParam(req), b);
    return { ok: true };
  });
  app.post("/api/requests/:id/findings", async (req, reply) => {
    const b = z.object({ category: z.enum(["LEGAL", "SECURITY", "PRIVACY"]), title: z.string().trim().min(3).max(200), outcome: z.enum(["ACCEPTABLE", "FALLBACK", "ESCALATE"]), severity: z.enum(["INFO", "LOW", "MEDIUM", "HIGH", "CRITICAL"]), rationale: z.string().trim().min(3).max(2000), key: z.string().max(60).optional() }).parse(req.body);
    return reply.code(201).send(await svc.addHumanFinding(ctx, auth(req), idParam(req), b));
  });
  app.post("/api/requests/:id/exceptions", async (req, reply) => {
    const b = z.object({ findingId: z.string().max(40).optional(), title: z.string().trim().min(3).max(200), rationale: z.string().trim().min(5).max(2000), compensatingControls: z.string().trim().min(3).max(2000), expiresAt: z.string() }).parse(req.body);
    return reply.code(201).send(await svc.createException(ctx, auth(req), idParam(req), b));
  });
  app.post("/api/requests/:id/decision", async (req) => {
    const b = z.object({ decision: z.enum(["APPROVED", "REJECTED"]), note: z.string().max(2000).optional() }).parse(req.body);
    await svc.decide(ctx, auth(req), idParam(req), b);
    return { ok: true };
  });
  app.post("/api/requests/:id/withdraw", async (req) => {
    const b = z.object({ note: z.string().max(2000).optional() }).strict().parse(req.body ?? {});
    await lifecycle.withdrawRequest(ctx, auth(req), idParam(req), b.note);
    return { ok: true };
  });
  app.get("/api/requests/:id/redline", async (req, reply) => {
    const { filename, buffer } = await lifecycle.redlineDocx(ctx, auth(req), idParam(req));
    reply.header("content-type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document").header("content-disposition", `attachment; filename="${filename}"`);
    return reply.send(buffer);
  });
  app.get("/api/requests/:id/package", async (req, reply) => {
    const u = auth(req);
    const p = await svc.approvalPackage(ctx, u, idParam(req));
    if ((req.query as { format?: string }).format === "md") {
      reply.header("content-type", "text/markdown; charset=utf-8").header("content-disposition", `attachment; filename="${p.reference}-approval-package.md"`);
      return packageMarkdown(p);
    }
    return p;
  });
  app.get("/api/requests/:id/ticket", async (req) => {
    const u = auth(req);
    if (!svc.isReviewer(u)) throw new svc.HttpError(403, "Reviewers only");
    return svc.ticketPayload(ctx, u, idParam(req));
  });

  /* ---------------------------------------------------------------- vendor portal (token auth) */
  const portalLimit = { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } };
  const tokenParam = (req: FastifyRequest) => z.object({ token: z.string().max(80) }).parse(req.params).token;
  app.get("/api/portal/:token", portalLimit, async (req) => svc.portalView(ctx, tokenParam(req)));
  app.put("/api/portal/:token/answers", portalLimit, async (req) => {
    const inv = await svc.resolveInvite(ctx, tokenParam(req));
    const r = await opts.db.vendorRequest.findUniqueOrThrow({ where: { id: inv.requestId } });
    if (r.status !== "IN_REVIEW") throw new svc.HttpError(409, "This review is closed");
    await svc.saveAnswers(ctx, inv.requestId, answersSchema.parse(req.body).answers, `vendor <${inv.email}>`);
    return { ok: true };
  });
  app.post("/api/portal/:token/documents", portalLimit, async (req, reply) => {
    const inv = await svc.resolveInvite(ctx, tokenParam(req));
    return reply.code(201).send(await upload(req, inv.requestId, `vendor <${inv.email}>`, true));
  });
  app.post("/api/portal/:token/questions/:qid", portalLimit, async (req) => {
    const { qid } = z.object({ qid: z.string().max(40) }).parse(req.params);
    const { response } = z.object({ response: z.string().trim().min(1).max(4000) }).parse(req.body);
    await svc.vendorAnswerQuestion(ctx, tokenParam(req), qid, response);
    return { ok: true };
  });

  /* ---------------------------------------------------------------- metrics, eval, admin */
  const reviewerOnly = (req: FastifyRequest) => {
    const u = auth(req);
    if (!svc.isReviewer(u)) throw new svc.HttpError(403, "Reviewers only");
    return u;
  };
  app.get("/api/metrics", async (req) => {
    reviewerOnly(req);
    return svc.metrics(ctx);
  });
  app.get("/api/eval", async (req) => {
    reviewerOnly(req);
    return svc.evalReport(ctx);
  });
  app.get("/api/outbox", async (req) => {
    reviewerOnly(req);
    const rows = await opts.db.outbox.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
    // portal links are bearer credentials; never echo them back
    return rows.map((r) => ({ ...r, body: r.body.replace(/\/portal\/[A-Za-z0-9_-]+/g, "/portal/[link hidden]") }));
  });
  app.post("/api/admin/baseline", async (req) => {
    const u = auth(req);
    if (u.role !== "ADMIN") throw new svc.HttpError(403, "Admins only");
    const { csv, source } = z.object({ csv: z.string().max(2_000_000), source: z.string().max(100).default("import") }).parse(req.body);
    return { imported: await svc.importBaseline(ctx, csv, source) };
  });
  app.post("/api/admin/sla-sweep", async (req) => {
    const u = auth(req);
    if (u.role !== "ADMIN") throw new svc.HttpError(403, "Admins only");
    return { reminded: await svc.slaSweep(ctx) };
  });
  app.get("/api/health", async () => ({ ok: true, ai: !!opts.complete }));

  return { app, ctx };
}

export type { FastifyReply };
