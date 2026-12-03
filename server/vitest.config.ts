import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Live tests call real APIs and a real checkout page.
    testTimeout: 60_000,
  },
});
