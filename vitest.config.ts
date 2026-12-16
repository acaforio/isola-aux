import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["ui/src/**/*.test.ts", "app/**/*.test.ts"],
    environment: "node",
  },
  cacheDir: ".cache/vitest",
});
