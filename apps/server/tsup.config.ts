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
  // Bundle EVERYTHING — workspace packages and npm deps alike — so the image
  // ships a self-contained ESM file and no node_modules at all. tsup's default
  // is to externalize package.json dependencies; that default cost ~342MB of
  // image, because node_modules carries each package's full distribution (docs,
  // tests, CJS+ESM duplicates, every locale) while the bundle keeps only
  // reachable code. Same 30 deps: 183MB installed vs ~6MB bundled.
  //
  // This works only because nothing resolves a module specifier at RUNTIME.
  // Two things used to, and both were removed rather than excepted:
  //   - pino's worker transport — `pino.transport({ targets: ["pino-roll"] })`
  //     resolves those strings from disk inside a worker_thread. Prod now writes
  //     stdout through a static import.
  //   - bull-board — its Hono adapter calls require.resolve() to find the UI's
  //     static assets. The dashboard was dropped; bullmq itself is unaffected.
  //
  // Keep it that way. A dependency that loads plugins/drivers by name at runtime
  // cannot be bundled — it would have to go in `external` and be shipped in a
  // node_modules, which is the 340MB this exists to avoid. It also fails only on
  // the code path that uses it, so a smoke test will not catch it.
  noExternal: [/.*/],
  // Provide a CJS `require` in the ESM output. Alias the import so it doesn't
  // collide with the `createRequire` import esbuild itself injects for bundled
  // CJS deps (now that @aibuddy packages are bundled — see noExternal above).
  banner: {
    js: "import { createRequire as __aibuddyCreateRequire } from 'module'; const require = __aibuddyCreateRequire(import.meta.url);",
  },
});
