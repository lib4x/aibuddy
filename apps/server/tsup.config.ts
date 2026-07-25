import { resolve } from "path";
import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/worker.ts", "src/db-migrate.ts"],
  format: ["esm"],
  outDir: "dist",
  splitting: false,
  sourcemap: true,
  clean: true,
  alias: {
    "@": resolve(__dirname, "src"),
  },
  // Bundle the workspace packages (@zapvol/common, @zapvol/backend) INTO the
  // server output so the production ESM image has no runtime dependency on the
  // packages' TS source / dist resolution. Real npm deps stay external (tsup
  // externalizes package.json dependencies by default) and load from
  // node_modules in the image.
  noExternal: [/^@zapvol\//],
  // Provide a CJS `require` in the ESM output. Alias the import so it doesn't
  // collide with the `createRequire` import esbuild itself injects for bundled
  // CJS deps (now that @zapvol packages are bundled — see noExternal above).
  banner: {
    js: "import { createRequire as __zapvolCreateRequire } from 'module'; const require = __zapvolCreateRequire(import.meta.url);",
  },
});
