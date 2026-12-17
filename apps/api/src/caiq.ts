import { mapCaiq, parseCsv, readCaiq, requiredControls, type Tier } from "@countersign/core";
import { HttpError, audit, resolveInvite, type Ctx } from "./service.js";

/** Maps a vendor's completed CAIQ onto this request's questionnaire. Nothing is saved: the vendor reviews, then saves. */
export async function importCaiq(ctx: Ctx, token: string, csv: string) {
  const invite = await resolveInvite(ctx, token);
  const request = await ctx.db.vendorRequest.findUniqueOrThrow({ where: { id: invite.requestId } });
  if (request.status !== "IN_REVIEW") throw new HttpError(409, "This review is closed");
  const responses = readCaiq(parseCsv(csv));
  if (!responses.length) throw new HttpError(422, "No CAIQ answers found. Export the CAIQ sheet as CSV with its Question ID and answer columns.");
  const controls = requiredControls(request.tier as Tier).map((c) => c.id);
  const answers = mapCaiq(responses, controls);
  await audit(ctx, request.id, `vendor <${invite.email}>`, "caiq.imported", { questions: responses.length, controlsFilled: answers.length });
  return { answers, questionsRead: responses.length, controlsFilled: answers.length, controlsTotal: controls.length };
}
