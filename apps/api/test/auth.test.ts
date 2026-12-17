/** Runs the full OIDC code flow against a local identity provider that signs real ID tokens. */
import { createHash } from "node:crypto";
import Fastify from "fastify";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createDb } from "../src/db.js";
import { loadEnv } from "../src/env.js";

const CLIENT_ID = "countersign";
const KEY_ID = "test-key";
const idp = Fastify();
const issued = new Map<string, { challenge: string; nonce: string; email: string }>();
let issuer = "";
let app: Awaited<ReturnType<typeof buildApp>>["app"];
let db: ReturnType<typeof createDb>;

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: KEY_ID, alg: "RS256", use: "sig" };
  idp.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => done(null, Object.fromEntries(new URLSearchParams(body as string))));
  idp.get("/.well-known/openid-configuration", async () => ({
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    jwks_uri: `${issuer}/jwks`,
    response_types_supported: ["code"],
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: ["RS256"],
    code_challenge_methods_supported: ["S256"],
  }));
  idp.get("/jwks", async () => ({ keys: [jwk] }));
  idp.post("/token", async (req, reply) => {
    const body = req.body as Record<string, string>;
    const grant = issued.get(body.code ?? "");
    const verifierHash = createHash("sha256").update(body.code_verifier ?? "").digest("base64url");
    if (!grant || verifierHash !== grant.challenge) return reply.code(400).send({ error: "invalid_grant" });
    issued.delete(body.code!);
    const idToken = await new SignJWT({ email: grant.email, email_verified: true, name: "Sky Rivera", nonce: grant.nonce })
      .setProtectedHeader({ alg: "RS256", kid: KEY_ID })
      .setIssuer(issuer)
      .setAudience(CLIENT_ID)
      .setSubject(grant.email)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
    return { access_token: "at", token_type: "Bearer", expires_in: 300, id_token: idToken };
  });
  issuer = await idp.listen({ port: 0, host: "127.0.0.1" });
  const env = loadEnv({ NODE_ENV: "test", OIDC_ISSUER: issuer, OIDC_CLIENT_ID: CLIENT_ID, OIDC_CLIENT_SECRET: "test-secret", DEMO_LOGIN: "false" });
  db = createDb(env.DATABASE_URL);
  ({ app } = await buildApp({ db, env }));
});

afterAll(async () => {
  await app.close();
  await idp.close();
  await db.$disconnect();
});

async function startLogin(email: string) {
  const start = await app.inject({ method: "GET", url: "/api/auth/oidc/start" });
  expect(start.statusCode).toBe(302);
  const location = new URL(start.headers.location as string);
  expect(location.origin + location.pathname).toBe(`${issuer}/authorize`);
  expect(location.searchParams.get("code_challenge_method")).toBe("S256");
  const code = `code-${Date.now()}-${Math.random()}`;
  issued.set(code, { challenge: location.searchParams.get("code_challenge")!, nonce: location.searchParams.get("nonce")!, email });
  const cookie = start.cookies.find((c) => c.name === "cs_oidc")!;
  return { code, state: location.searchParams.get("state")!, cookie: `cs_oidc=${cookie.value}` };
}

describe("single sign-on", () => {
  it("turns off demo sign-in when SSO is the only way in", async () => {
    expect((await app.inject({ method: "GET", url: "/api/auth/config" })).json()).toEqual({ sso: true, demo: false });
    expect((await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "dana@example.com" } })).statusCode).toBe(404);
  });

  it("signs in a new person as a requester of the organization that owns their email domain", async () => {
    const domain = `initech-${Date.now()}.example`;
    await db.tenant.create({ data: { slug: domain, name: "Initech", emailDomains: [domain] } });
    const email = `sso@${domain}`;
    const { code, state, cookie } = await startLogin(email);
    const done = await app.inject({ method: "GET", url: `/api/auth/oidc/callback?code=${encodeURIComponent(code)}&state=${state}`, headers: { cookie } });
    expect(done.statusCode).toBe(302);
    const session = done.cookies.find((c) => c.name === "cs_session")!;
    const me = (await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: `cs_session=${session.value}` } })).json();
    expect(me).toMatchObject({ email, name: "Sky Rivera", role: "REQUESTER", organization: "Initech" });
  });

  it("refuses a callback whose state doesn't match the one it issued", async () => {
    const { code, cookie } = await startLogin(`sso-bad-${Date.now()}@example.com`);
    const res = await app.inject({ method: "GET", url: `/api/auth/oidc/callback?code=${encodeURIComponent(code)}&state=forged`, headers: { cookie } });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toMatch(/\/login\?error=sso$/);
    expect(res.cookies.find((c) => c.name === "cs_session")).toBeUndefined();
  });

  it("refuses a callback without the signed login cookie", async () => {
    const { code, state } = await startLogin(`sso-nocookie-${Date.now()}@example.com`);
    const res = await app.inject({ method: "GET", url: `/api/auth/oidc/callback?code=${encodeURIComponent(code)}&state=${state}` });
    expect(res.headers.location).toMatch(/\/login\?error=sso$/);
    expect(res.cookies.find((c) => c.name === "cs_session")).toBeUndefined();
  });
});
