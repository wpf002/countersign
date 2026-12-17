import { z } from "zod";
import type { User } from "./db.js";
import { HttpError, actorLabel, audit, type Ctx } from "./service.js";

export const tenantSettingsSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    emailDomains: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, "Use a bare domain like acme.com")).max(20).optional(),
    fastLaneSampleRate: z.number().min(0).max(1).nullable().optional(),
    shareBenchmarks: z.boolean().optional(),
  })
  .strict();

const view = (t: { slug: string; name: string; emailDomains: string[]; fastLaneSampleRate: number | null; shareBenchmarks: boolean }) => ({ slug: t.slug, name: t.name, emailDomains: t.emailDomains, fastLaneSampleRate: t.fastLaneSampleRate, shareBenchmarks: t.shareBenchmarks });

export async function tenantFor(ctx: Ctx, user: User) {
  return view(await ctx.db.tenant.findUniqueOrThrow({ where: { id: user.tenantId } }));
}

export async function updateTenant(ctx: Ctx, user: User, body: z.infer<typeof tenantSettingsSchema>) {
  if (user.role !== "ADMIN") throw new HttpError(403, "Admins only");
  const updated = await ctx.db.tenant.update({ where: { id: user.tenantId }, data: body });
  await audit(ctx, null, actorLabel(user), "tenant.updated", body);
  return view(updated);
}
