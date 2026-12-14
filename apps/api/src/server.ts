import { buildApp } from "./app.js";
import { createDb } from "./db.js";
import { loadEnv } from "./env.js";
import { anthropicComplete } from "./lib/anthropic.js";
import { slaSweep } from "./service.js";

const env = loadEnv();
const db = createDb(env.DATABASE_URL);
const complete = env.ANTHROPIC_API_KEY ? anthropicComplete(env.ANTHROPIC_API_KEY, env.ANTHROPIC_MODEL) : undefined;
const { app, ctx } = await buildApp({ db, env, complete, logger: true });

const sweep = setInterval(() => {
  slaSweep(ctx).catch((e) => app.log.error(e, "SLA sweep failed"));
}, 10 * 60_000);

const shutdown = async () => {
  clearInterval(sweep);
  await app.close();
  await db.$disconnect();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await app.listen({ port: env.API_PORT, host: "0.0.0.0" });
app.log.info(`AI review ${complete ? "on" : "off (set ANTHROPIC_API_KEY to enable)"}`);
