import { AlignmentType, DeletedTextRun, Document, HeadingLevel, InsertedTextRun, Packer, Paragraph, TextRun } from "docx";
import { redlineEntries, toCsv, type Intake, type Outcome } from "@countersign/core";
import type { User } from "./db.js";
import { HttpError, actorLabel, audit, contractPlaybookVersion, createRequest, listVendors, loadRequest, setTaskStatus, type Ctx } from "./service.js";

const LIFECYCLE_ROLES = ["PROCUREMENT", "ADMIN"];
const REDLINE_ROLES = ["LEGAL", "PRIVACY", "PROCUREMENT", "ADMIN"];
const REDLINE_AUTHOR = "Countersign Playbook";

/** Opens a fresh review of an existing vendor, reusing the last intake so routing reflects today's policy. */
export async function startReassessment(ctx: Ctx, user: User, vendorId: string) {
  if (!LIFECYCLE_ROLES.includes(user.role)) throw new HttpError(403, "Procurement only");
  const latest = await ctx.db.vendorRequest.findFirst({ where: { vendorId }, orderBy: { submittedAt: "desc" }, include: { requester: true } });
  if (!latest) throw new HttpError(404, "Vendor not found");
  if (latest.status === "IN_REVIEW") throw new HttpError(409, "A review is already open for this vendor");
  const created = await createRequest(ctx, latest.requester, latest.intake as unknown as Intake);
  await audit(ctx, created.id, actorLabel(user), "request.reassessment_started", { previousRequestId: latest.id });
  return created;
}

export async function withdrawRequest(ctx: Ctx, user: User, requestId: string, note: string | undefined) {
  const r = await loadRequest(ctx, user, requestId);
  const owner = r.requesterId === user.id;
  if (!owner && !LIFECYCLE_ROLES.includes(user.role)) throw new HttpError(403, "Only the requester or procurement can withdraw");
  if (r.status !== "IN_REVIEW") throw new HttpError(409, "Request is closed");
  for (const t of r.tasks.filter((t) => t.status !== "DONE")) await setTaskStatus(ctx, t.id, "DONE", actorLabel(user));
  await ctx.db.vendorRequest.update({ where: { id: requestId }, data: { status: "WITHDRAWN", closedAt: ctx.now ? ctx.now() : new Date(), decidedById: user.id, decisionNote: note?.trim() || null } });
  await ctx.db.vendorInvite.updateMany({ where: { requestId, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit(ctx, requestId, actorLabel(user), "request.withdrawn", { note });
}

const isoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

const STANDING_LABEL: Record<string, string> = { IN_REVIEW: "In Review", CURRENT: "Current", DUE_SOON: "Reassess Soon", OVERDUE: "Reassess Overdue", REJECTED: "Rejected", WITHDRAWN: "Withdrawn" };

export async function vendorsCsv(ctx: Ctx, user: User): Promise<string> {
  const rows = await listVendors(ctx, user);
  return toCsv(
    ["Vendor", "Domain", "Reference", "Tier", "Standing", "Residual Risk", "Reassess By", "Next Evidence Expiry", "Requests"],
    rows.map((v) => [v.name, v.domain, v.latest.reference, v.latest.tier, STANDING_LABEL[v.standing] ?? v.standing, v.residualRisk, isoDate(v.reassessBy), isoDate(v.nextEvidenceExpiry), v.requestCount]),
  );
}

export async function redlineDocx(ctx: Ctx, user: User, requestId: string): Promise<{ filename: string; buffer: Buffer }> {
  if (!REDLINE_ROLES.includes(user.role)) throw new HttpError(403, "Legal, privacy or procurement only");
  const r = await loadRequest(ctx, user, requestId);
  const entries = redlineEntries(
    r.findings.map((f) => ({
      key: f.key,
      category: f.category,
      title: f.title,
      outcome: (f.reviewerOutcome ?? f.outcome) as Outcome,
      status: f.status,
      rationale: f.rationale,
      suggestion: f.suggestion,
      citation: f.citation as { start: number; end: number; quote: string } | null,
    })),
  );
  if (!entries.length) throw new HttpError(409, "No open contract findings with playbook language");
  const date = (ctx.now ? ctx.now() : new Date()).toISOString();
  const revision = { author: REDLINE_AUTHOR, date };
  let revisionId = 0;
  const body = entries.flatMap((e) => [
    new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(e.title)] }),
    new Paragraph({
      children: [new DeletedTextRun({ id: ++revisionId, ...revision, text: e.original }), new TextRun(" "), new InsertedTextRun({ id: ++revisionId, ...revision, text: e.proposed })],
    }),
    new Paragraph({ children: [new TextRun({ text: e.rationale, italics: true, color: "5A6070" })] }),
  ]);
  const playbookVersion = await contractPlaybookVersion(ctx, requestId);
  const doc = new Document({
    creator: REDLINE_AUTHOR,
    title: `${r.vendor.name} redline`,
    sections: [
      {
        children: [
          new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(`${r.vendor.name} Redline`)] }),
          new Paragraph({ alignment: AlignmentType.LEFT, children: [new TextRun({ text: `${r.reference} · Playbook ${playbookVersion} · ${entries.length} changes · ${date.slice(0, 10)}`, color: "5A6070" })] }),
          ...body,
        ],
      },
    ],
  });
  await audit(ctx, requestId, actorLabel(user), "redline.exported", { changes: entries.length });
  return { filename: `${r.reference}-redline.docx`, buffer: await Packer.toBuffer(doc) };
}
