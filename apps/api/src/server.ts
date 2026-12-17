import { buildApp } from "./app.js";
import { createDb } from "./db.js";
import { loadEnv } from "./env.js";
import { anthropicComplete } from "./lib/anthropic.js";
import { deliverPending, transportsFromEnv } from "./lib/delivery.js";
import { serviceNowFromEnv, syncTicketStates } from "./lib/servicenow.js";
import { ocrStatus } from "./lib/ocr.js";
import { renewalSweep } from "./renewals.js";
import { slaSweep } from "./service.js";
import { signalSweep } from "./signals.js";

const DELIVERY_INTERVAL_MS = 15_000;
const SWEEP_INTERVAL_MS = 10 * 60_000;

const env = loadEnv();
const db = createDb(env.DATABASE_URL);
const complete = env.ANTHROPIC_API_KEY ? anthropicComplete(env.ANTHROPIC_API_KEY, env.ANTHROPIC_MODEL) : undefined;
const { app, ctx } = await buildApp({ db, env, complete, logger: true });

const serviceNow = serviceNowFromEnv(env);
const sweep = setInterval(() => {
  slaSweep(ctx).catch((e) => app.log.error(e, "SLA sweep failed"));
  renewalSweep(ctx).catch((e) => app.log.error(e, "Renewal sweep failed"));
  signalSweep(ctx).catch((e) => app.log.error(e, "Signal sweep failed"));
  if (serviceNow)
    syncTicketStates(db, serviceNow)
      .then(({ failed }) => failed.length && app.log.warn({ failed }, "ServiceNow records could not be read"))
      .catch((e) => app.log.error(e, "ServiceNow sync failed"));
}, SWEEP_INTERVAL_MS);

const transports = transportsFromEnv(env, db);
const delivery = setInterval(() => {
  deliverPending(db, transports).catch((e) => app.log.error(e, "Outbox delivery failed"));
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
app.log.info(`Delivery: ${Object.keys(transports).join(", ") || "none configured, messages stay in the Outbox"}`);
const ocr = await ocrStatus();
if (ocr.available) app.log.info("OCR on");
else app.log.warn({ reason: ocr.reason }, "OCR off: scanned PDFs will be refused. Install tesseract and poppler.");
