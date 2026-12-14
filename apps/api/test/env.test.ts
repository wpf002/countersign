import { describe, expect, it } from "vitest";
import { loadEnv } from "../src/env.js";

const sso = { OIDC_ISSUER: "https://login.example.com", OIDC_CLIENT_ID: "cs", OIDC_CLIENT_SECRET: "s" };
const production = { NODE_ENV: "production", S3_BUCKET: "countersign-docs", ...sso };

describe("environment", () => {
  it("keeps demo sign-in on in development and off in production", () => {
    expect(loadEnv({ NODE_ENV: "development" }).DEMO_LOGIN).toBe(true);
    expect(loadEnv({ NODE_ENV: "development", DEMO_LOGIN: "" }).DEMO_LOGIN).toBe(true);
    expect(loadEnv({ NODE_ENV: "development", DEMO_LOGIN: "false" }).DEMO_LOGIN).toBe(false);
    expect(loadEnv(production).DEMO_LOGIN).toBe(false);
  });

  it("fails fast on unsafe or incomplete production config", () => {
    expect(() => loadEnv({ ...production, OIDC_ISSUER: "" })).toThrow(/single sign-on/);
    expect(() => loadEnv({ ...production, S3_BUCKET: "" })).toThrow(/object storage/);
    expect(() => loadEnv({ ...production, DEMO_LOGIN: "true" })).toThrow(/Demo sign-in/);
    expect(() => loadEnv({ FILE_ENCRYPTION_KEY_PREVIOUS: "short" })).toThrow(/FILE_ENCRYPTION_KEY_PREVIOUS/);
    expect(() => loadEnv({ OIDC_ISSUER: "https://login.example.com", OIDC_CLIENT_ID: "" })).toThrow(/OIDC_CLIENT_ID/);
    expect(() => loadEnv({ FILE_ENCRYPTION_KEY: "short" })).toThrow(/FILE_ENCRYPTION_KEY/);
  });
});
