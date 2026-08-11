import { resolve } from "path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
  },
  resolve: {
    alias: [
      { find: /^@aibuddy\/common\/(.+)$/, replacement: resolve(__dirname, "../common/src/$1") },
      { find: "@aibuddy/common", replacement: resolve(__dirname, "../common/src/index.ts") },
    ],
  },
});
