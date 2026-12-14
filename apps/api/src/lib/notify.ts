import type { Db } from "../db.js";
import type { Channel } from "./delivery.js";

export interface Message {
  channel: Channel;
  to: string;
  subject: string;
  body: string;
  payload?: unknown;
}

/** Every notification is queued in the Outbox; the delivery worker sends it and keeps the audit trail. */
export async function notify(db: Db, msg: Message): Promise<void> {
  await db.outbox.create({
    data: { channel: msg.channel, to: msg.to, subject: msg.subject, body: msg.body, payload: (msg.payload ?? undefined) as never },
  });
}
