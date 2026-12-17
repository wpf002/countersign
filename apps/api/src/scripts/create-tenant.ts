import { parseArgs } from "node:util";
import { createDb } from "../db.js";
import { loadEnv } from "../env.js";
import { createTenant, newTenantSchema } from "../tenants.js";

const { values } = parseArgs({
  options: { slug: { type: "string" }, name: { type: "string" }, domain: { type: "string", multiple: true }, "admin-email": { type: "string" }, "admin-name": { type: "string" } },
});
const input = newTenantSchema.parse({ slug: values.slug, name: values.name, domains: values.domain ?? [], adminEmail: values["admin-email"], adminName: values["admin-name"] });
const env = loadEnv();
const db = createDb(env.DATABASE_URL);
const { tenant, admin } = await createTenant(db, input);
await db.$disconnect();
process.stdout.write(`Created ${tenant.name} (${tenant.slug}). ${admin.email} is its admin; people on ${tenant.emailDomains.join(", ")} join it at first sign-in.\n`);
