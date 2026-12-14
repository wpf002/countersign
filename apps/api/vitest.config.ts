import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // loads ../../.env so integration tests hit the same local Postgres as dev
    setupFiles: ["dotenv/config"],
    globalSetup: ["test/minio.setup.ts"],
    testTimeout: 30_000,
    fileParallelism: false,
  },
});
