import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { expect } from "vitest";

export const FIX = join(__dirname, "../../../fixtures");

export const intake = {
  vendorName: `Test Vendor ${Date.now()}`,
  serviceDescription: "HR review tool",
  businessJustification: "We need structured performance reviews.",
  category: "SAAS",
  annualSpendUsd: 30000,
  dataTypes: ["PERSONAL"],
  access: "SSO_USER",
  criticality: "MEDIUM",
  usesVendorPaper: true,
  offshoreDataProcessing: false,
};

export function multipart(fields: Record<string, string>, file: { name: string; content: Buffer; type: string }) {
  const b = "----cs" + Math.random().toString(16).slice(2);
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`), file.content, Buffer.from(`\r\n--${b}--\r\n`));
  return { payload: Buffer.concat(parts), headers: { "content-type": `multipart/form-data; boundary=${b}` } };
}

/** Demo sign-in, cached per email because the login route is rate limited. */
export function sessionCache(app: () => FastifyInstance, origin: string) {
  const sessions = new Map<string, { cookie: string; origin: string }>();
  return async (email: string) => {
    const cached = sessions.get(email);
    if (cached) return cached;
    const res = await app().inject({ method: "POST", url: "/api/auth/login", payload: { email }, headers: { origin } });
    expect(res.statusCode).toBe(200);
    const c = res.cookies.find((x) => x.name === "cs_session")!;
    const session = { cookie: `cs_session=${c.value}`, origin };
    sessions.set(email, session);
    return session;
  };
}
