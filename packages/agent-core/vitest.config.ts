import { defineConfig } from "vitest/config";
import { resolve } from "path";

export default defineConfig({
  test: {
    globals: true,
  },
  resolve: {
    alias: {
      "@zapvol/common": resolve(__dirname, "../common/src/index.ts"),
      "@zapvol/common/*": resolve(__dirname, "../common/src/*"),
    },
  },
});
