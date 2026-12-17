import { z } from "zod";

const ENCRYPTION_KEY_BYTES = 32;
const optionalUrl = z.string().url().optional().or(z.literal("").transform(() => undefined));

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().url(),
  API_PORT: z.coerce.number().default(4000),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),
  WEB_ORIGIN: z.string().url().default("http://localhost:3000"),
  ANTHROPIC_API_KEY: z.string().optional().transform((v) => v || undefined),
  ANTHROPIC_MODEL: z.string().default("claude-sonnet-5-5"),
  SLACK_WEBHOOK_URL: optionalUrl,
  SMTP_URL: z.string().optional().transform((v) => v || undefined),
  MAIL_FROM: z.string().default("Countersign <countersign@localhost>"),
  TICKET_WEBHOOK_URL: optionalUrl,
  TICKET_WEBHOOK_TOKEN: z.string().optional().transform((v) => v || undefined),
  SERVICENOW_URL: optionalUrl,
  SERVICENOW_USER: z.string().optional().transform((v) => v || undefined),
  SERVICENOW_PASSWORD: z.string().optional().transform((v) => v || undefined),
  SERVICENOW_TABLE: z.string().regex(/^[a-z][a-z0-9_]{1,79}$/, "SERVICENOW_TABLE must be a table name like sc_task").default("sc_task"),
  FILE_ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, "base64").length === ENCRYPTION_KEY_BYTES, "FILE_ENCRYPTION_KEY must be 32 bytes, base64. Generate with: openssl rand -base64 32"),
  FILE_ENCRYPTION_KEY_PREVIOUS: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(",").map((k) => k.trim()).filter(Boolean) : []))
    .refine((keys) => keys.every((k) => Buffer.from(k, "base64").length === ENCRYPTION_KEY_BYTES), "Each FILE_ENCRYPTION_KEY_PREVIOUS entry must be 32 bytes, base64"),
  S3_BUCKET: z.string().optional().transform((v) => v || undefined),
  S3_REGION: z.string().default("us-east-1"),
  S3_ENDPOINT: optionalUrl,
  S3_ACCESS_KEY_ID: z.string().optional().transform((v) => v || undefined),
  S3_SECRET_ACCESS_KEY: z.string().optional().transform((v) => v || undefined),
  OIDC_ISSUER: optionalUrl,
  OIDC_CLIENT_ID: z.string().optional().transform((v) => v || undefined),
  OIDC_CLIENT_SECRET: z.string().optional().transform((v) => v || undefined),
  DEMO_LOGIN: z
    .enum(["true", "false", ""])
    .optional()
    .transform((v) => (v ? v === "true" : undefined)),
  FAST_LANE_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0.1),
  FIXTURES_DIR: z.string().optional(),
});

const withRules = schema
  .refine((e) => !e.SERVICENOW_URL || (e.SERVICENOW_USER && e.SERVICENOW_PASSWORD), { message: "SERVICENOW_URL needs SERVICENOW_USER and SERVICENOW_PASSWORD", path: ["SERVICENOW_URL"] })
  .refine((e) => e.NODE_ENV !== "production" || !e.SERVICENOW_URL || e.SERVICENOW_URL.startsWith("https://"), { message: "SERVICENOW_URL must use https", path: ["SERVICENOW_URL"] })
  .refine((e) => !e.OIDC_ISSUER || (e.OIDC_CLIENT_ID && e.OIDC_CLIENT_SECRET), { message: "OIDC_ISSUER needs OIDC_CLIENT_ID and OIDC_CLIENT_SECRET", path: ["OIDC_ISSUER"] })
  .refine((e) => e.NODE_ENV !== "production" || e.OIDC_ISSUER, { message: "Production needs single sign-on (OIDC_ISSUER)", path: ["OIDC_ISSUER"] })
  .refine((e) => e.NODE_ENV !== "production" || e.S3_BUCKET, { message: "Production needs object storage for documents (S3_BUCKET)", path: ["S3_BUCKET"] })
  .transform((e) => ({ ...e, DEMO_LOGIN: e.DEMO_LOGIN ?? e.NODE_ENV !== "production" }))
  .refine((e) => e.NODE_ENV !== "production" || !e.DEMO_LOGIN, { message: "Demo sign-in can't run in production", path: ["DEMO_LOGIN"] });

export type Env = z.infer<typeof withRules>;

export function loadEnv(overrides: Partial<Record<keyof Env, unknown>> = {}): Env {
  const parsed = withRules.safeParse({ ...process.env, ...overrides });
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment:\n${msg}`);
  }
  return parsed.data;
}

/** Current key first; older keys only decrypt, so documents survive a rotation until re-sealed. */
export const encryptionKeys = (env: Pick<Env, "FILE_ENCRYPTION_KEY" | "FILE_ENCRYPTION_KEY_PREVIOUS">) => [env.FILE_ENCRYPTION_KEY, ...env.FILE_ENCRYPTION_KEY_PREVIOUS];
