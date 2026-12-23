import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    globalSetup: ["./src/tests/isolated.mjs"],
    setupFiles: ["./src/tests/setup.ts"],
    fileParallelism: false,
    testTimeout: 20000,
  },
});
