import { RENEWABLE_EVIDENCE, RENEWAL_STAGE_DAYS, renewalAction, renewalStage } from "@countersign/core";
import { notify } from "./lib/notify.js";
import { audit, issueInvite, now, reference, type Ctx } from "./service.js";

const EVIDENCE_LABEL: Record<string, string> = { SOC2: "SOC 2 report", ISO27001: "ISO 27001 certificate", INSURANCE: "insurance certificate", PENTEST: "penetration test report", BRIDGE_LETTER: "bridge letter" };

/** Current renewable documents on each vendor's latest request, when that request was approved. */
async function expiringDocuments(ctx: Ctx, horizon: Date) {
  const docs = await ctx.db.document.findMany({
    where: { current: true, type: { in: [...RENEWABLE_EVIDENCE] }, expiresAt: { not: null, lte: horizon }, request: { status: "APPROVED" } },
    include: { renewal: true, request: { include: { vendor: { include: { requests: { select: { submittedAt: true } } } }, invites: { where: { revokedAt: null }, orderBy: { createdAt: "desc" }, take: 1 } } } },
  });
  return docs.filter((d) => d.request.vendor.requests.every((other) => other.submittedAt <= d.request.submittedAt));
}

type ExpiringDocument = Awaited<ReturnType<typeof expiringDocuments>>[number];

async function sendRenewal(ctx: Ctx, doc: ExpiringDocument, email: string | null, first: boolean) {
  const { request } = doc;
  const label = EVIDENCE_LABEL[doc.type] ?? "document";
  const expiry = doc.expiresAt!.toISOString().slice(0, 10);
  if (!email) {
    await notify(ctx.db, { channel: "SLACK", to: "#vendor-security", subject: `${request.vendor.name}: ${label} expires ${expiry}`, body: `${reference(request.number)} has no vendor contact on file. Send them a portal link to collect the new ${label}.` });
    return;
  }
  const url = await issueInvite(ctx, request.id, email);
  const subject = `${request.vendor.name}: ${first ? "updated" : "reminder, updated"} ${label} needed by ${expiry}`;
  await notify(ctx.db, { channel: "EMAIL", to: email, subject, body: `Your ${label} on file expires ${expiry}. Upload the new one here: ${url}` });
}

/** Asks the vendor for replacements of expiring evidence at 60 days, and reminds at 30 and 7. */
export async function renewalSweep(ctx: Ctx): Promise<number> {
  const at = now(ctx);
  const horizon = new Date(at.getTime() + RENEWAL_STAGE_DAYS[0] * 86_400_000);
  let sent = 0;
  for (const doc of await expiringDocuments(ctx, horizon)) {
    if (doc.renewal?.fulfilledAt) continue;
    const action = renewalAction(doc.expiresAt!, at, doc.renewal?.stage ?? 0);
    if (!action) continue;
    const email = doc.renewal ? doc.renewal.email : (doc.request.invites[0]?.email ?? null);
    await sendRenewal(ctx, doc, email, action === "REQUEST");
    const stage = renewalStage(doc.expiresAt!, at);
    if (doc.renewal) {
      await ctx.db.evidenceRenewal.update({ where: { id: doc.renewal.id }, data: { stage, lastSentAt: at } });
    } else {
      await ctx.db.evidenceRenewal.create({ data: { requestId: doc.requestId, sourceDocumentId: doc.id, type: doc.type, expiresAt: doc.expiresAt!, email, stage, requestedAt: at, lastSentAt: at } });
    }
    await audit(ctx, doc.requestId, "system", action === "REQUEST" ? "renewal.requested" : "renewal.reminded", { type: doc.type, stage, email });
    sent++;
  }
  return sent;
}
