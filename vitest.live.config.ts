import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": resolve(__dirname, "apps/dashboard/src"),
    },
  },
  test: {
    include: ["tests/live/**/*.test.ts"],
    pool: "forks",
    isolate: true,
    fileParallelism: false,
    setupFiles: ["./tests/live/_setup.ts"],
    globals: false,
    testTimeout: 180_000,
    hookTimeout: 60_000,
  },
});
