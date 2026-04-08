import { resolve } from "path";
import { defineConfig } from "vitest/config";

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
