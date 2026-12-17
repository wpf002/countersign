import { buildApp } from "./app.js";
import { createDb } from "./db.js";
import { loadEnv } from "./env.js";
import { anthropicComplete } from "./lib/anthropic.js";
import { transportsFromEnv } from "./lib/delivery.js";
import { ocrStatus } from "./lib/ocr.js";
import { deliverTenant, forEachTenant, sweepTenant } from "./workers.js";

const DELIVERY_INTERVAL_MS = 15_000;
const SWEEP_INTERVAL_MS = 10 * 60_000;

const env = loadEnv();
const db = createDb(env.DATABASE_URL);
const complete = env.ANTHROPIC_API_KEY ? anthropicComplete(env.ANTHROPIC_API_KEY, env.ANTHROPIC_MODEL) : undefined;
const { app, ctx } = await buildApp({ db, env, complete, logger: true });

const logFailures = (label: string) => (failures: { tenantId: string; error: string }[]) => {
  if (failures.length) app.log.error({ failures }, label);
};

const sweep = setInterval(() => {
  forEachTenant(ctx, (tenantId) => sweepTenant(ctx, tenantId))
    .then(logFailures("Sweep failed"))
    .catch((e) => app.log.error(e, "Sweep failed"));
}, SWEEP_INTERVAL_MS);

const delivery = setInterval(() => {
  forEachTenant(ctx, async (tenantId) => {
    await deliverTenant(ctx, tenantId);
  })
    .then(logFailures("Outbox delivery failed"))
    .catch((e) => app.log.error(e, "Outbox delivery failed"));
}, DELIVERY_INTERVAL_MS);

const shutdown = async () => {
  clearInterval(sweep);
  clearInterval(delivery);
  await app.close();
  await db.$disconnect();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await app.listen({ port: env.API_PORT, host: "0.0.0.0" });
app.log.info(`AI review ${complete ? "on" : "off (set ANTHROPIC_API_KEY to enable)"}`);
app.log.info(`Deployment delivery: ${Object.keys(transportsFromEnv(env, db)).join(", ") || "none configured"}. Organizations add their own on Settings.`);
const ocr = await ocrStatus();
if (ocr.available) app.log.info("OCR on");
else app.log.warn({ reason: ocr.reason }, "OCR off: scanned PDFs will be refused. Install tesseract and poppler.");
