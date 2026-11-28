import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname) } },
  test: {
    environment: "node",
    include: [
      "tests/unit/**/*.test.ts",
      "tests/integration/**/*.test.ts",
      "tests/evaluation/**/*.test.ts",
    ],
    coverage: { provider: "v8", include: ["lib/**"], reporter: ["text", "lcov"] },
  },
});
