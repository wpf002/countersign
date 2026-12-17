import type { Intake } from "@countersign/core";
import type { User } from "./db.js";
import type { Zip, ZipRequest } from "./lib/zip.js";
import { audit, createRequest, type Ctx } from "./service.js";

const DAY_MS = 86_400_000;
/** First sync reaches back this far; later syncs start from the last one. */
const FIRST_SYNC_DAYS = 30;
const MAX_FIELD_CHARS = 500;

/**
 * Zip sends no data classification, so an imported request assumes the riskiest answers
 * (customer data, production access, high criticality) until a reviewer sees otherwise.
 */
function intakeFor(zip: ZipRequest): Intake {
  const vendorName = (zip.vendor?.name || zip.name || `Zip ${zip.request_number}`).trim().slice(0, 120);
  const description = (zip.description || zip.name || vendorName).trim();
  return {
    vendorName,
    serviceDescription: description.slice(0, MAX_FIELD_CHARS),
    businessJustification: `Opened from Zip request ${zip.request_number}. ${description}`.slice(0, MAX_FIELD_CHARS),
    category: "OTHER",
    annualSpendUsd: 0,
    dataTypes: ["CUSTOMER"],
    access: "PRODUCTION",
    criticality: "HIGH",
    usesVendorPaper: true,
    offshoreDataProcessing: false,
  };
}

/** The Zip requester if they have an account here, else the organization's first admin. */
async function requesterFor(ctx: Ctx, zip: ZipRequest): Promise<User | null> {
  const email = zip.requester?.email?.trim().toLowerCase();
  const match = email ? await ctx.db.user.findUnique({ where: { email } }) : null;
  return match ?? ctx.db.user.findFirst({ where: { role: "ADMIN" }, orderBy: { createdAt: "asc" } });
}

/** Opens a review for each new Zip security review and records the sync on the integration. */
export async function importZipRequests(ctx: Ctx, zip: Zip, at: Date): Promise<{ imported: number; skipped: string[] }> {
  const integration = await ctx.db.integration.findFirstOrThrow({ where: { kind: "ZIP" } });
  const since = integration.lastSyncAt ?? new Date(at.getTime() - FIRST_SYNC_DAYS * DAY_MS);
  const skipped: string[] = [];
  let imported = 0;
  try {
    for (const request of await zip.openSecurityReviews(since)) {
      if (await ctx.db.vendorRequest.findFirst({ where: { zipRequestId: request.id }, select: { id: true } })) continue;
      const requester = await requesterFor(ctx, request);
      if (!requester) {
        skipped.push(`${request.request_number}: no admin to own it`);
        continue;
      }
      const created = await createRequest(ctx, requester, intakeFor(request));
      await ctx.db.vendorRequest.update({ where: { id: created.id }, data: { zipRequestId: request.id, zipRequestNumber: request.request_number, zipLink: request.request_link ?? null } });
      await audit(ctx, created.id, "Zip", "zip.imported", { zipRequest: request.request_number });
      imported++;
    }
    await ctx.db.integration.update({ where: { id: integration.id }, data: { lastSyncAt: at, lastError: skipped.length ? skipped.join("; ").slice(0, MAX_FIELD_CHARS) : null } });
  } catch (e) {
    await ctx.db.integration.update({ where: { id: integration.id }, data: { lastError: (e as Error).message.slice(0, MAX_FIELD_CHARS) } });
    throw e;
  }
  return { imported, skipped };
}
