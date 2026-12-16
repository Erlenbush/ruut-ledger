import { defineConfig } from "vitest/config";

// Pure-logic tests only (no Workers runtime). Add @cloudflare/vitest-pool-workers
// once it supports vitest 5 — see docs/decisions.md.
export default defineConfig({
  test: { include: ["test/**/*.test.ts"], environment: "node" },
});
