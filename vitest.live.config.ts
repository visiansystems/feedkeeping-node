import { defineConfig } from "vitest/config";

// Runs against a real API: FEEDKEEPING_KEY and FEEDKEEPING_API_URL must be set. See test/live.live.test.ts.
export default defineConfig({ test: { include: ["test/**/*.live.test.ts"], testTimeout: 120_000, hookTimeout: 120_000, fileParallelism: false } });
