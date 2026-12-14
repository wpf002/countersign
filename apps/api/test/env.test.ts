import { describe, expect, it } from "vitest";
import { loadEnv } from "../src/env.js";

const sso = { OIDC_ISSUER: "https://login.example.com", OIDC_CLIENT_ID: "cs", OIDC_CLIENT_SECRET: "s" };

describe("environment", () => {
  it("keeps demo sign-in on in development and off in production", () => {
    expect(loadEnv({ NODE_ENV: "development" }).DEMO_LOGIN).toBe(true);
    expect(loadEnv({ NODE_ENV: "development", DEMO_LOGIN: "" }).DEMO_LOGIN).toBe(true);
    expect(loadEnv({ NODE_ENV: "development", DEMO_LOGIN: "false" }).DEMO_LOGIN).toBe(false);
    expect(loadEnv({ NODE_ENV: "production", ...sso }).DEMO_LOGIN).toBe(false);
  });

  it("fails fast on unsafe or incomplete production config", () => {
    expect(() => loadEnv({ NODE_ENV: "production", OIDC_ISSUER: "" })).toThrow(/single sign-on/);
    expect(() => loadEnv({ NODE_ENV: "production", ...sso, DEMO_LOGIN: "true" })).toThrow(/Demo sign-in/);
    expect(() => loadEnv({ OIDC_ISSUER: "https://login.example.com", OIDC_CLIENT_ID: "" })).toThrow(/OIDC_CLIENT_ID/);
    expect(() => loadEnv({ FILE_ENCRYPTION_KEY: "short" })).toThrow(/FILE_ENCRYPTION_KEY/);
  });
});
