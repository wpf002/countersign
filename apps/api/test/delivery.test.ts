import { afterAll, describe, expect, it } from "vitest";
import { createDb } from "../src/db.js";
import { loadEnv } from "../src/env.js";
import { MAX_ATTEMPTS, backoffMs, deliverPending } from "../src/lib/delivery.js";

const env = loadEnv({ NODE_ENV: "test" });
const db = createDb(env.DATABASE_URL);
afterAll(() => db.$disconnect());

/** Delivery runs only over a private channel name so other queued rows never interfere. */
async function queue(subject: string) {
  return db.outbox.create({ data: { channel: "TICKET", to: `delivery-test-${Date.now()}`, subject, body: "b" } });
}

describe("outbox delivery", () => {
  it("backs off exponentially and caps the wait", () => {
    expect(backoffMs(1)).toBe(60_000);
    expect(backoffMs(3)).toBe(240_000);
    expect(backoffMs(20)).toBe(3_600_000);
  });

  it("marks sent messages and retries failed ones later until the attempt limit", async () => {
    await db.outbox.updateMany({ where: { channel: "TICKET", sentAt: null }, data: { sentAt: new Date() } });
    const ok = await queue("ok");
    const bad = await queue("bad");
    const sentSubjects: string[] = [];
    const transports = {
      TICKET: async (m: { subject: string }) => {
        if (m.subject === "bad") throw new Error("HTTP 503");
        sentSubjects.push(m.subject);
      },
    };
    const now = new Date();
    expect(await deliverPending(db, transports, now)).toEqual({ sent: 1, failed: 1 });
    expect(sentSubjects).toEqual(["ok"]);
    expect((await db.outbox.findUniqueOrThrow({ where: { id: ok.id } })).sentAt).not.toBeNull();
    const failed = await db.outbox.findUniqueOrThrow({ where: { id: bad.id } });
    expect(failed).toMatchObject({ attempts: 1, error: "HTTP 503", sentAt: null });
    expect(failed.nextAttemptAt.getTime()).toBe(now.getTime() + 60_000);

    expect(await deliverPending(db, transports, now)).toEqual({ sent: 0, failed: 0 });
    await db.outbox.update({ where: { id: bad.id }, data: { attempts: MAX_ATTEMPTS } });
    expect(await deliverPending(db, transports, new Date(now.getTime() + 86_400_000))).toEqual({ sent: 0, failed: 0 });
  });

  it("leaves channels with no transport queued", async () => {
    const row = await db.outbox.create({ data: { channel: "EMAIL", to: "nobody@example.com", subject: "s", body: "b" } });
    await deliverPending(db, { TICKET: async () => undefined }, new Date());
    expect((await db.outbox.findUniqueOrThrow({ where: { id: row.id } })).attempts).toBe(0);
    await db.outbox.delete({ where: { id: row.id } });
  });
});
