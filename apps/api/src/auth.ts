import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import * as oidc from "openid-client";
import { z } from "zod";
import type { Db, User } from "./db.js";
import type { Env } from "./env.js";
import { HttpError, audit } from "./service.js";

export const SESSION_COOKIE = "cs_session";
export const SESSION_HOURS = 12;
const HOUR_MS = 3_600_000;
const OIDC_COOKIE = "cs_oidc";
const OIDC_COOKIE_SECONDS = 600;
const OIDC_SCOPE = "openid email profile";
const SSO_FAILED_URL = (env: Env) => `${env.WEB_ORIGIN}/login?error=sso`;
const LOGIN_LIMIT = { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } };

const pendingLogin = z.object({ verifier: z.string(), state: z.string(), nonce: z.string() });
const idClaims = z.object({ email: z.string().email(), email_verified: z.boolean().optional(), name: z.string().optional() });

export async function sessionUser(db: Db, req: FastifyRequest): Promise<User | null> {
  const raw = req.cookies[SESSION_COOKIE];
  if (!raw) return null;
  const un = req.unsignCookie(raw);
  if (!un.valid || !un.value) return null;
  const [userId, issued] = un.value.split(".");
  if (!userId || !issued || Date.now() - Number(issued) > SESSION_HOURS * HOUR_MS) return null;
  return db.user.findUnique({ where: { id: userId } });
}

function startSession(reply: FastifyReply, user: User, secure: boolean) {
  reply.setCookie(SESSION_COOKIE, `${user.id}.${Date.now()}`, { signed: true, httpOnly: true, sameSite: "lax", secure, path: "/", maxAge: SESSION_HOURS * 3600 });
}

/** Local http issuers are only allowed outside production, for development identity providers. */
async function discover(env: Env): Promise<oidc.Configuration> {
  const issuer = new URL(env.OIDC_ISSUER!);
  const insecure = issuer.protocol === "http:" && env.NODE_ENV !== "production";
  return oidc.discovery(issuer, env.OIDC_CLIENT_ID!, env.OIDC_CLIENT_SECRET!, undefined, insecure ? { execute: [oidc.allowInsecureRequests] } : undefined);
}

/** A new user joins the tenant that lists their email domain; a single-tenant deployment takes everyone. */
async function tenantForEmail(db: Db, email: string) {
  const domain = email.split("@")[1] ?? "";
  const tenants = await db.tenant.findMany({ select: { id: true, emailDomains: true } });
  const match = tenants.find((t) => t.emailDomains.includes(domain)) ?? (tenants.length === 1 ? tenants[0] : undefined);
  if (!match) throw new HttpError(403, "Your email domain isn't set up for any organization here. Ask your admin to add it.");
  return match;
}

/** Signs in an existing user by verified email, or creates a requester on first sign-in. */
async function userForClaims(db: Db, claims: z.infer<typeof idClaims>): Promise<User> {
  if (claims.email_verified === false) throw new HttpError(403, "Your identity provider hasn't verified this email");
  const email = claims.email.toLowerCase();
  const existing = await db.user.findUnique({ where: { email } });
  if (existing) return existing;
  const tenant = await tenantForEmail(db, email);
  return db.user.create({ data: { email, name: claims.name?.trim() || email.split("@")[0]!, role: "REQUESTER", tenantId: tenant.id } });
}

export function registerAuth(app: FastifyInstance, db: Db, env: Env) {
  const secure = env.NODE_ENV === "production";
  const redirectUri = `${env.WEB_ORIGIN}/api/auth/oidc/callback`;
  let configuration: Promise<oidc.Configuration> | null = null;
  const oidcConfig = () => {
    configuration ??= discover(env).catch((e: Error) => {
      configuration = null;
      throw e;
    });
    return configuration;
  };

  app.get("/api/auth/config", async () => ({ sso: !!env.OIDC_ISSUER, demo: env.DEMO_LOGIN }));

  app.get("/api/auth/users", async () => {
    if (!env.DEMO_LOGIN) throw new HttpError(404, "Not found");
    return db.user.findMany({ select: { id: true, name: true, email: true, role: true }, orderBy: { role: "asc" } });
  });
  app.post("/api/auth/login", LOGIN_LIMIT, async (req, reply) => {
    if (!env.DEMO_LOGIN) throw new HttpError(404, "Not found");
    const { email } = z.object({ email: z.string().email() }).parse(req.body);
    const user = await db.user.findUnique({ where: { email } });
    if (!user) throw new HttpError(401, "Unknown user");
    startSession(reply, user, secure);
    return { id: user.id, name: user.name, role: user.role };
  });

  app.get("/api/auth/oidc/start", LOGIN_LIMIT, async (_req, reply) => {
    if (!env.OIDC_ISSUER) throw new HttpError(404, "Not found");
    const config = await oidcConfig();
    const verifier = oidc.randomPKCECodeVerifier();
    const pending = { verifier, state: oidc.randomState(), nonce: oidc.randomNonce() };
    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: redirectUri,
      scope: OIDC_SCOPE,
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: "S256",
      state: pending.state,
      nonce: pending.nonce,
    });
    reply.setCookie(OIDC_COOKIE, JSON.stringify(pending), { signed: true, httpOnly: true, sameSite: "lax", secure, path: "/api/auth/oidc", maxAge: OIDC_COOKIE_SECONDS });
    return reply.redirect(url.href);
  });

  app.get("/api/auth/oidc/callback", LOGIN_LIMIT, async (req, reply) => {
    if (!env.OIDC_ISSUER) throw new HttpError(404, "Not found");
    const raw = req.cookies[OIDC_COOKIE];
    reply.clearCookie(OIDC_COOKIE, { path: "/api/auth/oidc" });
    const un = raw ? req.unsignCookie(raw) : null;
    const pending = un?.valid && un.value ? pendingLogin.safeParse(JSON.parse(un.value)) : null;
    if (!pending?.success) return reply.redirect(SSO_FAILED_URL(env));
    const callbackUrl = new URL(req.url, redirectUri);
    const user = await oidc
      .authorizationCodeGrant(await oidcConfig(), callbackUrl, { pkceCodeVerifier: pending.data.verifier, expectedState: pending.data.state, expectedNonce: pending.data.nonce })
      .then((tokens) => userForClaims(db, idClaims.parse(tokens.claims())))
      .catch((e: Error) => {
        req.log.warn({ err: e.message }, "OIDC callback rejected");
        return null;
      });
    if (!user) return reply.redirect(SSO_FAILED_URL(env));
    startSession(reply, user, secure);
    await audit({ db, env }, null, `${user.name} (${user.role.toLowerCase()})`, "auth.sso_login", { email: user.email });
    return reply.redirect(`${env.WEB_ORIGIN}/`);
  });

  app.post("/api/auth/logout", async (_req, reply) => {
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  });
  // 200 with null when signed out, so the web app can check the session without an error
  app.get("/api/auth/me", async (req) => {
    const u = req.user;
    if (!u) return null;
    const tenant = await db.tenant.findUniqueOrThrow({ where: { id: u.tenantId }, select: { name: true } });
    return { id: u.id, name: u.name, email: u.email, role: u.role, organization: tenant.name };
  });
}
