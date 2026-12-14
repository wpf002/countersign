import type { Db } from "../db.js";

export interface Message {
  channel: "EMAIL" | "SLACK" | "TICKET";
  to: string;
  subject: string;
  body: string;
  payload?: unknown;
}

/**
 * Every notification lands in the Outbox table first (audit trail + retry), then
 * Slack is attempted if a webhook is configured. Email/ticket delivery is left to a
 * worker that drains the Outbox; for the PoC the Outbox page is the inbox.
 */
export async function notify(db: Db, msg: Message, slackWebhook?: string): Promise<void> {
  const row = await db.outbox.create({
    data: { channel: msg.channel, to: msg.to, subject: msg.subject, body: msg.body, payload: (msg.payload ?? undefined) as never },
  });
  if (msg.channel === "SLACK" && slackWebhook) {
    try {
      const res = await fetch(slackWebhook, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: `*${msg.subject}*\n${msg.body}` }),
        signal: AbortSignal.timeout(5000),
      });
      await db.outbox.update({ where: { id: row.id }, data: res.ok ? { sentAt: new Date() } : { error: `HTTP ${res.status}` } });
    } catch (e) {
      await db.outbox.update({ where: { id: row.id }, data: { error: (e as Error).message.slice(0, 300) } });
    }
  }
}
