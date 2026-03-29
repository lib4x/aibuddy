import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["cjs"],
  outDir: "dist",
  splitting: false,
  // Bundle @zapvol/common (including sub-path imports like @zapvol/common/tools/*)
  // into the output so Electron can require() without needing TS source resolution
  noExternal: [/@zapvol\/.*/],
});
