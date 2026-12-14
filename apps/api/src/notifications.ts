import type { User } from "./db.js";
import type { Ctx } from "./service.js";

const FEED_SIZE = 30;
const IN_APP_CHANNELS = ["EMAIL", "SLACK"];

/** Portal links are bearer credentials, so they never leave the server in a listing. */
export const redactPortalLinks = (text: string) => text.replace(/\/portal\/[A-Za-z0-9_-]+/g, "/portal/[link hidden]");

/** A user's feed: messages sent to their email, plus their role's review channel. */
function recipientsFor(user: User): string[] {
  const channels = user.role === "ADMIN" ? [] : [`#vendor-${user.role.toLowerCase()}`];
  return [user.email, ...channels];
}

export async function notificationsFor(ctx: Ctx, user: User) {
  const rows = await ctx.db.outbox.findMany({
    where: { to: { in: recipientsFor(user) }, channel: { in: IN_APP_CHANNELS } },
    orderBy: { createdAt: "desc" },
    take: FEED_SIZE,
  });
  const seen = user.notificationsSeenAt?.getTime() ?? 0;
  const items = rows.map((r) => ({ id: r.id, subject: r.subject, body: redactPortalLinks(r.body), at: r.createdAt, unread: r.createdAt.getTime() > seen }));
  return { unread: items.filter((i) => i.unread).length, items };
}

export async function markNotificationsSeen(ctx: Ctx, user: User) {
  await ctx.db.user.update({ where: { id: user.id }, data: { notificationsSeenAt: ctx.now ? ctx.now() : new Date() } });
}
