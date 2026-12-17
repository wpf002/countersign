import { mapCaiq, mapSig, parseCsv, readCaiq, readSig, requiredControls, type SigMapping, type Tier } from "@countersign/core";
import { HttpError, audit, resolveInvite, type Ctx } from "./service.js";

export type QuestionnaireFormat = "CAIQ" | "SIG_LITE";

const NOT_FOUND: Record<QuestionnaireFormat, string> = {
  CAIQ: "No CAIQ answers found. Export the CAIQ sheet as CSV with its Question ID and answer columns.",
  SIG_LITE: "No SIG Lite answers found. Export the SIG Lite sheet as CSV with its Ques Num and Response columns.",
};

/** Maps a vendor's completed CAIQ or SIG Lite onto this request's questionnaire. Nothing is saved: the vendor reviews, then saves. */
export async function importQuestionnaire(ctx: Ctx, token: string, csv: string, format: QuestionnaireFormat) {
  const invite = await resolveInvite(ctx, token);
  const request = await ctx.db.vendorRequest.findUniqueOrThrow({ where: { id: invite.requestId }, include: { tenant: { select: { sigLiteMapping: true } } } });
  if (request.status !== "IN_REVIEW") throw new HttpError(409, "This review is closed");
  const sigMapping = request.tenant.sigLiteMapping as SigMapping | null;
  if (format === "SIG_LITE" && !sigMapping) throw new HttpError(409, "SIG Lite import isn't set up for this review");
  const rows = parseCsv(csv);
  const responses = format === "CAIQ" ? readCaiq(rows) : readSig(rows);
  if (!responses.length) throw new HttpError(422, NOT_FOUND[format]);
  const controls = requiredControls(request.tier as Tier).map((c) => c.id);
  const answers = format === "CAIQ" ? mapCaiq(responses, controls) : mapSig(responses, controls, sigMapping!);
  await audit(ctx, request.id, `vendor <${invite.email}>`, `${format.toLowerCase()}.imported`, { questions: responses.length, controlsFilled: answers.length });
  return { answers, questionsRead: responses.length, controlsFilled: answers.length, controlsTotal: controls.length };
}
