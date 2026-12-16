import { defineConfig } from "vitest/config";

// Unit tests run in Node; integration tests use wrangler's getPlatformProxy for
// real local D1/R2 (see test/integration/harness.ts). @cloudflare/vitest-pool-workers
// waits on vitest 5 support (D-006).
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: { WRANGLER_SEND_METRICS: "false" },
  },
});
