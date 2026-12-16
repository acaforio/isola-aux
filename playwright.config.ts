import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  outputDir: "temp/e2e-results",
  timeout: 120_000,
  workers: 1,
  reporter: [["list"]],
});
