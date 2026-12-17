import { CONTROLS, parseCsv, readSigMapping, type SigMapping } from "@countersign/core";
import { z } from "zod";
import type { Db, IntegrationKind, User } from "./db.js";
import { encryptionKeys } from "./env.js";
import { integrationInput, openSecret, sealSecret } from "./lib/integration-config.js";
import { UnsafeUrl, assertPublicUrl } from "./lib/outbound.js";
import { HttpError, actorLabel, audit, type Ctx } from "./service.js";

const DOMAIN = /^[a-z0-9.-]+\.[a-z]{2,}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{1,39}$/;
const KINDS = Object.keys(integrationInput) as IntegrationKind[];

export const tenantSettingsSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    emailDomains: z.array(z.string().trim().toLowerCase().regex(DOMAIN, "Use a bare domain like acme.com")).max(20).optional(),
    fastLaneSampleRate: z.number().min(0).max(1).nullable().optional(),
    shareBenchmarks: z.boolean().optional(),
  })
  .strict();

export const kindSchema = z.object({ kind: z.enum(KINDS as [IntegrationKind, ...IntegrationKind[]]) }).strict();

const requireAdmin = (user: User) => {
  if (user.role !== "ADMIN") throw new HttpError(403, "Admins only");
};

type TenantRow = { slug: string; name: string; emailDomains: string[]; fastLaneSampleRate: number | null; shareBenchmarks: boolean; sigLiteMapping: unknown };

const view = (t: TenantRow) => ({
  slug: t.slug,
  name: t.name,
  emailDomains: t.emailDomains,
  fastLaneSampleRate: t.fastLaneSampleRate,
  shareBenchmarks: t.shareBenchmarks,
  sigLiteMapped: Object.keys((t.sigLiteMapping as SigMapping | null) ?? {}).length,
});

export async function tenantFor(ctx: Ctx, user: User) {
  return view(await ctx.db.tenant.findUniqueOrThrow({ where: { id: user.tenantId } }));
}

export async function updateTenant(ctx: Ctx, user: User, body: z.infer<typeof tenantSettingsSchema>) {
  requireAdmin(user);
  const updated = await ctx.db.tenant.update({ where: { id: user.tenantId }, data: body });
  await audit(ctx, null, actorLabel(user), "tenant.updated", body);
  return view(updated);
}

/** Every kind, configured or not. Secrets are never returned; only whether one is stored. */
export async function listIntegrations(ctx: Ctx, user: User) {
  requireAdmin(user);
  const rows = await ctx.db.integration.findMany();
  return KINDS.map((kind) => {
    const row = rows.find((r) => r.kind === kind);
    return { kind, configured: Boolean(row), settings: row?.settings ?? null, lastSyncAt: row?.lastSyncAt ?? null, lastError: row?.lastError ?? null, updatedBy: row?.updatedBy ?? null };
  });
}

async function checkUrls(ctx: Ctx, settings: Record<string, unknown>) {
  if (typeof settings.url !== "string") return;
  await assertPublicUrl(settings.url, ctx.env.NODE_ENV === "production").catch((e: Error) => {
    throw e instanceof UnsafeUrl ? new HttpError(400, e.message) : e;
  });
}

/** Saves one integration. A blank secret on an existing integration keeps the stored one. */
export async function saveIntegration(ctx: Ctx, user: User, kind: IntegrationKind, body: unknown) {
  requireAdmin(user);
  const existing = await ctx.db.integration.findFirst({ where: { kind } });
  const raw = z.object({ settings: z.record(z.unknown()), secret: z.string().max(500).optional() }).strict().parse(body);
  const secret = raw.secret || (existing ? openSecret(existing.secret, encryptionKeys(ctx.env)) : "");
  const parsed = integrationInput[kind].parse({ settings: raw.settings, secret });
  await checkUrls(ctx, parsed.settings);
  const data = { settings: parsed.settings, secret: sealSecret(parsed.secret, ctx.env.FILE_ENCRYPTION_KEY), updatedBy: actorLabel(user), lastError: null };
  if (existing) await ctx.db.integration.update({ where: { id: existing.id }, data });
  else await ctx.db.integration.create({ data: { kind, ...data } });
  await audit(ctx, null, actorLabel(user), "integration.saved", { kind, settings: parsed.settings });
  return (await listIntegrations(ctx, user)).find((i) => i.kind === kind);
}

export async function removeIntegration(ctx: Ctx, user: User, kind: IntegrationKind) {
  requireAdmin(user);
  const { count } = await ctx.db.integration.deleteMany({ where: { kind } });
  if (!count) throw new HttpError(404, "Not connected");
  await audit(ctx, null, actorLabel(user), "integration.removed", { kind });
}

/** Replaces the organization's SIG Lite mapping from a CSV of question number and control ID. */
export async function saveSigMapping(ctx: Ctx, user: User, csv: string) {
  requireAdmin(user);
  const { mapping, unknown } = readSigMapping(parseCsv(csv), CONTROLS.map((c) => c.id));
  const controls = Object.keys(mapping).length;
  if (!controls) throw new HttpError(422, "No mappings found. Use two columns: SIG question number, control ID (like MFA).");
  await ctx.db.tenant.update({ where: { id: user.tenantId }, data: { sigLiteMapping: mapping } });
  await audit(ctx, null, actorLabel(user), "sig.mapping.saved", { controls, unknown });
  return { controls, questions: Object.values(mapping).flat().length, unknown };
}

export const newTenantSchema = z
  .object({
    slug: z.string().regex(SLUG, "Use lowercase letters, digits and hyphens"),
    name: z.string().trim().min(1).max(80),
    domains: z.array(z.string().toLowerCase().regex(DOMAIN)).min(1).max(20),
    adminEmail: z.string().email().toLowerCase(),
    adminName: z.string().trim().min(1).max(80),
  })
  .strict();

/** Creates an organization and its first admin. Run by the operator, not by any tenant. */
export async function createTenant(db: Db, input: z.infer<typeof newTenantSchema>) {
  if (!input.domains.includes(input.adminEmail.split("@")[1]!)) throw new Error(`${input.adminEmail} isn't on ${input.domains.join(", ")}`);
  return db.$transaction(async (tx) => {
    const tenant = await tx.tenant.create({ data: { slug: input.slug, name: input.name, emailDomains: input.domains } });
    const admin = await tx.user.create({ data: { email: input.adminEmail, name: input.adminName, role: "ADMIN", tenantId: tenant.id } });
    await tx.auditLog.create({ data: { tenantId: tenant.id, actor: "operator", action: "tenant.created", detail: { slug: input.slug, admin: admin.email } } });
    return { tenant, admin };
  });
}
