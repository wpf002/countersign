import nodemailer from "nodemailer";
import type { Db } from "../db.js";
import type { Env } from "../env.js";
import type { ResolvedIntegrations } from "./integration-config.js";
import { assertPublicUrl } from "./outbound.js";
import { serviceNowClient, serviceNowFromEnv, serviceNowTransport } from "./servicenow.js";
import { zipClient, zipTransport, type Zip } from "./zip.js";

export type Channel = "EMAIL" | "SLACK" | "TICKET" | "ZIP";

export interface OutboxMessage {
  to: string;
  subject: string;
  body: string;
  payload: unknown;
}

/** Sends one message or throws. A channel with no transport stays queued. */
export type Transport = (msg: OutboxMessage) => Promise<void>;
export type Transports = Partial<Record<Channel, Transport>>;

export const MAX_ATTEMPTS = 5;
const BATCH_SIZE = 25;
const BASE_BACKOFF_MS = 60_000;
const MAX_BACKOFF_MS = 60 * 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_ERROR_CHARS = 300;
const SMTP_PORT = 587;
const SMTPS_PORT = 465;

export const backoffMs = (attempts: number) => Math.min(BASE_BACKOFF_MS * 2 ** Math.max(0, attempts - 1), MAX_BACKOFF_MS);

async function postJson(url: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

export function transportsFromEnv(env: Env, db: Db): Transports {
  const transports: Transports = {};
  const slackUrl = env.SLACK_WEBHOOK_URL;
  if (slackUrl) transports.SLACK = (m) => postJson(slackUrl, { text: `*${m.subject}*\n${m.body}` });
  const smtpUrl = env.SMTP_URL;
  if (smtpUrl) {
    const url = new URL(smtpUrl);
    const mailer = nodemailer.createTransport({
      host: url.hostname,
      port: Number(url.port) || (url.protocol === "smtps:" ? SMTPS_PORT : SMTP_PORT),
      secure: url.protocol === "smtps:",
      auth: url.username ? { user: decodeURIComponent(url.username), pass: decodeURIComponent(url.password) } : undefined,
      connectionTimeout: REQUEST_TIMEOUT_MS,
      socketTimeout: REQUEST_TIMEOUT_MS,
    });
    transports.EMAIL = async (m) => {
      await mailer.sendMail({ from: env.MAIL_FROM, to: m.to, subject: m.subject, text: m.body });
    };
  }
  const serviceNow = serviceNowFromEnv(env);
  const ticketUrl = env.TICKET_WEBHOOK_URL;
  if (serviceNow) transports.TICKET = serviceNowTransport(db, serviceNow);
  else if (ticketUrl) {
    const auth: Record<string, string> = env.TICKET_WEBHOOK_TOKEN ? { authorization: `Bearer ${env.TICKET_WEBHOOK_TOKEN}` } : {};
    transports.TICKET = (m) => postJson(ticketUrl, m.payload ?? { summary: m.subject, description: m.body }, auth);
  }
  return transports;
}

/** Organization that owns the deployment-wide Slack and ticket settings; others must set their own. */
export const DEFAULT_TENANT = "default";

/**
 * Email goes through the deployment's SMTP for everyone. Slack and tickets use the organization's own
 * integration, and fall back to the deployment's settings only for the default organization, so one
 * organization's messages never land in another's channel.
 */
export function transportsForTenant(env: Env, db: Db, tenantId: string, own: ResolvedIntegrations, zipFor: (apiKey: string) => Zip = zipClient): Transports {
  const deployment = transportsFromEnv(env, db);
  const transports: Transports = tenantId === DEFAULT_TENANT ? deployment : deployment.EMAIL ? { EMAIL: deployment.EMAIL } : {};
  const production = env.NODE_ENV === "production";
  if (own.SLACK) {
    const url = own.SLACK.secret;
    transports.SLACK = (m) => postJson(url, { text: `*${m.subject}*\n${m.body}` });
  }
  if (own.SERVICENOW) {
    const { url, user, table } = own.SERVICENOW.settings;
    transports.TICKET = serviceNowTransport(db, serviceNowClient({ url, user, table, password: own.SERVICENOW.secret }, () => assertPublicUrl(url, production)));
  } else if (own.TICKET_WEBHOOK) {
    const { settings, secret } = own.TICKET_WEBHOOK;
    const auth: Record<string, string> = secret ? { authorization: `Bearer ${secret}` } : {};
    transports.TICKET = async (m) => {
      await assertPublicUrl(settings.url, production);
      await postJson(settings.url, m.payload ?? { summary: m.subject, description: m.body }, auth);
    };
  }
  if (own.ZIP) transports.ZIP = zipTransport(zipFor(own.ZIP.secret));
  return transports;
}

/** Drains due Outbox rows once. Failures back off exponentially and stop after MAX_ATTEMPTS. */
export async function deliverPending(db: Db, transports: Transports, now = new Date()): Promise<{ sent: number; failed: number }> {
  const channels = Object.keys(transports);
  if (!channels.length) return { sent: 0, failed: 0 };
  const due = await db.outbox.findMany({
    where: { sentAt: null, attempts: { lt: MAX_ATTEMPTS }, nextAttemptAt: { lte: now }, channel: { in: channels } },
    orderBy: { createdAt: "asc" },
    take: BATCH_SIZE,
  });
  let sent = 0;
  let failed = 0;
  for (const row of due) {
    const send = transports[row.channel as Channel]!;
    try {
      await send({ to: row.to, subject: row.subject, body: row.body, payload: row.payload });
      await db.outbox.update({ where: { id: row.id }, data: { sentAt: now, error: null, attempts: row.attempts + 1 } });
      sent++;
    } catch (e) {
      const attempts = row.attempts + 1;
      await db.outbox.update({ where: { id: row.id }, data: { attempts, error: (e as Error).message.slice(0, MAX_ERROR_CHARS), nextAttemptAt: new Date(now.getTime() + backoffMs(attempts)) } });
      failed++;
    }
  }
  return { sent, failed };
}
