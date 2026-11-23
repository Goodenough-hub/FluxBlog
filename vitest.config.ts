import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    include: [
      "src/**/*.test.ts",
      "studio-react/src/**/*.test.ts",
      "cli/src/**/*.test.ts",
    ],
    environment: "node",
  },
});
