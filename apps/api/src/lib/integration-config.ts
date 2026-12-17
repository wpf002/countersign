import { z } from "zod";
import type { Db, IntegrationKind } from "../db.js";
import { decryptBytes, encryptBytes } from "./crypto.js";

const SLACK_WEBHOOK = /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]+$/;
const TABLE_NAME = /^[a-z][a-z0-9_]{1,79}$/;

/** What an admin enters for each kind. `secret` is sealed at rest and never returned. */
export const integrationInput = {
  SLACK: z.object({ settings: z.object({}).strict(), secret: z.string().trim().regex(SLACK_WEBHOOK, "Paste a Slack incoming webhook URL") }).strict(),
  TICKET_WEBHOOK: z.object({ settings: z.object({ url: z.string().trim().url().max(500) }).strict(), secret: z.string().trim().max(500) }).strict(),
  SERVICENOW: z
    .object({
      settings: z.object({ url: z.string().trim().url().max(300), user: z.string().trim().min(1).max(120), table: z.string().trim().regex(TABLE_NAME, "Use a table name like sc_task") }).strict(),
      secret: z.string().min(1).max(500),
    })
    .strict(),
  ZIP: z.object({ settings: z.object({}).strict(), secret: z.string().trim().min(10).max(500) }).strict(),
} satisfies Record<IntegrationKind, z.ZodTypeAny>;

export type IntegrationInput<K extends IntegrationKind> = z.infer<(typeof integrationInput)[K]>;

export interface ResolvedIntegrations {
  SLACK?: IntegrationInput<"SLACK">;
  TICKET_WEBHOOK?: IntegrationInput<"TICKET_WEBHOOK">;
  SERVICENOW?: IntegrationInput<"SERVICENOW">;
  ZIP?: IntegrationInput<"ZIP">;
}

export const sealSecret = (secret: string, key: string) => encryptBytes(Buffer.from(secret, "utf8"), key).toString("base64");
export const openSecret = (sealed: string, keys: readonly string[]) => decryptBytes(Buffer.from(sealed, "base64"), keys).toString("utf8");

/** The current tenant's integrations with secrets opened. A row that no longer parses is skipped and reported. */
export async function loadIntegrations(db: Db, keys: readonly string[]): Promise<{ integrations: ResolvedIntegrations; invalid: IntegrationKind[] }> {
  const rows = await db.integration.findMany();
  const integrations: ResolvedIntegrations = {};
  const invalid: IntegrationKind[] = [];
  for (const row of rows) {
    const parsed = integrationInput[row.kind].safeParse({ settings: row.settings, secret: openSecret(row.secret, keys) });
    if (parsed.success) Object.assign(integrations, { [row.kind]: parsed.data });
    else invalid.push(row.kind);
  }
  return { integrations, invalid };
}
