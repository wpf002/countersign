import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { Prisma, createDb } from "../src/db.js";
import { encryptionKeys, loadEnv } from "../src/env.js";
import { loadIntegrations } from "../src/lib/integration-config.js";
import { UnsafeUrl, assertPublicUrl } from "../src/lib/outbound.js";
import { createTenant } from "../src/tenants.js";
import { FIX, intake, multipart, sessionCache } from "./helpers.js";

const env = loadEnv({ NODE_ENV: "test" });
const db = createDb(env.DATABASE_URL);
let app: Awaited<ReturnType<typeof buildApp>>["app"];
const login = sessionCache(() => app, env.WEB_ORIGIN);
let seededMapping: Prisma.InputJsonValue | typeof Prisma.DbNull = Prisma.DbNull;

beforeAll(async () => {
  ({ app } = await buildApp({ db, env }));
  const tenant = await db.tenant.findUniqueOrThrow({ where: { id: "default" } });
  seededMapping = (tenant.sigLiteMapping as Prisma.InputJsonValue | null) ?? Prisma.DbNull;
  await db.tenant.update({ where: { id: "default" }, data: { sigLiteMapping: Prisma.DbNull } });
});
afterAll(async () => {
  await db.integration.deleteMany({ where: { tenantId: "default" } });
  await db.tenant.update({ where: { id: "default" }, data: { sigLiteMapping: seededMapping } });
  await app.close();
  await db.$disconnect();
});

async function portalFor(email: string) {
  const dana = await login("dana@example.com");
  const sam = await login("sam@example.com");
  const { id } = (await app.inject({ method: "POST", url: "/api/requests", payload: { ...intake, vendorName: `Org Test Vendor ${Date.now()}` }, headers: dana })).json();
  const invite = (await app.inject({ method: "POST", url: `/api/requests/${id}/invites`, payload: { email }, headers: sam })).json();
  return { id, token: invite.url.split("/portal/")[1] as string };
}

describe("organization integrations", () => {
  it("refuses URLs that resolve to private addresses in production", async () => {
    await expect(assertPublicUrl("https://localhost/hook", true)).rejects.toBeInstanceOf(UnsafeUrl);
    await expect(assertPublicUrl("http://tickets.example/hook", true)).rejects.toThrow(/https/);
    await expect(assertPublicUrl("https://user:pass@tickets.example/hook", true)).rejects.toThrow(/credentials/);
  });

  it("validates each kind, keeps the stored secret when the field is left blank, and removes on request", async () => {
    const admin = await login("admin@example.com");
    const put = (kind: string, payload: unknown) => app.inject({ method: "PUT", url: `/api/tenant/integrations/${kind}`, payload: payload as object, headers: admin });
    expect((await put("SLACK", { settings: {}, secret: "https://evil.example/hook" })).statusCode).toBe(400);
    expect((await put("SERVICENOW", { settings: { url: "http://127.0.0.1:9", user: "svc", table: "sc_task; drop" }, secret: "pw" })).statusCode).toBe(400);
    expect((await put("SERVICENOW", { settings: { url: "http://127.0.0.1:9", user: "svc", table: "sc_task" }, secret: "first-password" })).statusCode).toBe(200);
    expect((await put("SERVICENOW", { settings: { url: "http://127.0.0.1:9", user: "svc2", table: "sc_task" } })).statusCode).toBe(200);
    const { integrations } = await loadIntegrations(db, encryptionKeys(env));
    expect(integrations.SERVICENOW).toEqual({ settings: { url: "http://127.0.0.1:9", user: "svc2", table: "sc_task" }, secret: "first-password" });
    const listed = (await app.inject({ method: "GET", url: "/api/tenant/integrations", headers: admin })).json();
    expect(listed.map((i: { kind: string }) => i.kind)).toEqual(["SLACK", "TICKET_WEBHOOK", "SERVICENOW", "ZIP"]);
    expect(JSON.stringify(listed)).not.toContain("first-password");
    expect((await app.inject({ method: "DELETE", url: "/api/tenant/integrations/SERVICENOW", headers: admin })).statusCode).toBe(204);
    expect((await app.inject({ method: "DELETE", url: "/api/tenant/integrations/SERVICENOW", headers: admin })).statusCode).toBe(404);
  });

  it("creates an organization only with an admin on one of its domains", async () => {
    const stamp = Date.now();
    await expect(createTenant(db, { slug: `bad-${stamp}`, name: "Bad", domains: ["bad.example"], adminEmail: "someone@elsewhere.example", adminName: "S" })).rejects.toThrow(/isn't on/);
    const { tenant, admin } = await createTenant(db, { slug: `good-${stamp}`, name: "Good", domains: [`good-${stamp}.example`], adminEmail: `a@good-${stamp}.example`, adminName: "Ada" });
    expect(admin).toMatchObject({ role: "ADMIN", tenantId: tenant.id });
  });
});

describe("SIG Lite import", () => {
  it("maps a vendor's SIG Lite through the organization's own mapping", async () => {
    const { token } = await portalFor("sec@sig.example");
    expect((await app.inject({ method: "GET", url: `/api/portal/${token}` })).json().sigLiteImport).toBe(false);
    const sheet = multipart({}, { name: "sig.csv", content: readFileSync(join(FIX, "sig-lite-sample.csv")), type: "text/csv" });
    expect((await app.inject({ method: "POST", url: `/api/portal/${token}/sig`, payload: sheet.payload, headers: sheet.headers })).statusCode).toBe(409);

    const admin = await login("admin@example.com");
    const mapping = multipart({}, { name: "mapping.csv", content: readFileSync(join(FIX, "sig-lite-mapping-sample.csv")), type: "text/csv" });
    const saved = await app.inject({ method: "PUT", url: "/api/tenant/sig-mapping", payload: mapping.payload, headers: { ...admin, ...mapping.headers } });
    expect(saved.json()).toEqual({ controls: 7, questions: 8, unknown: [] });

    expect((await app.inject({ method: "GET", url: `/api/portal/${token}` })).json().sigLiteImport).toBe(true);
    const again = multipart({}, { name: "sig.csv", content: readFileSync(join(FIX, "sig-lite-sample.csv")), type: "text/csv" });
    const result = (await app.inject({ method: "POST", url: `/api/portal/${token}/sig`, payload: again.payload, headers: again.headers })).json();
    const answers = Object.fromEntries(result.answers.map((a: { controlId: string; answer: string }) => [a.controlId, a.answer]));
    expect(answers).toMatchObject({ MFA: "YES", SSO: "NO", ENCRYPTION_TRANSIT: "YES" });
    expect(result.questionsRead).toBe(6);
  });
});

describe("trust-center package import", () => {
  it("adds each readable document with its evidence type and reports the rest", async () => {
    const { id, token } = await portalFor("sec@package.example");
    const zip = multipart({}, { name: "trust-center.zip", content: readFileSync(join(FIX, "trust-package-sample.zip")), type: "application/zip" });
    const res = await app.inject({ method: "POST", url: `/api/portal/${token}/package`, payload: zip.payload, headers: zip.headers });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({
      added: [
        { name: "Northwind_SOC2_Type_II_2026.pdf", type: "SOC2" },
        { name: "Certificate-of-Insurance.txt", type: "INSURANCE" },
      ],
      skipped: [{ name: "logo.png", reason: "Not a PDF, DOCX or text file" }],
    });
    const docs = await db.document.findMany({ where: { requestId: id, current: true }, select: { type: true, fromVendor: true } });
    expect(docs).toEqual(expect.arrayContaining([{ type: "SOC2", fromVendor: true }, { type: "INSURANCE", fromVendor: true }]));

    const notZip = multipart({}, { name: "trust.zip", content: Buffer.from("not a zip"), type: "application/zip" });
    expect((await app.inject({ method: "POST", url: `/api/portal/${token}/package`, payload: notZip.payload, headers: notZip.headers })).statusCode).toBe(415);
    const broken = multipart({}, { name: "trust.zip", content: Buffer.from("PK\x03\x04garbage"), type: "application/zip" });
    expect((await app.inject({ method: "POST", url: `/api/portal/${token}/package`, payload: broken.payload, headers: broken.headers })).statusCode).toBe(422);
  });
});
