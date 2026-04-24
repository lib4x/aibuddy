/**
 * inline-svg-watch — Astro integration that invalidates MD modules when a
 * watched SVG changes in dev.
 *
 * Why this exists
 * ---------------
 * `remark-inline-svg.mjs` reads `public/docs/images/*.svg` at MD-transform
 * time to inline them into HTML. Vite/Astro's dependency tracking only
 * watches the MD source file — it has no way to know about the SVGs that
 * remark plugins transitively read. So editing an SVG alone does NOT
 * trigger re-transform; the dev server keeps serving stale inlined HTML
 * (and `.astro/data-store.json` keeps a stale copy across restarts).
 *
 * This integration closes the gap at dev time:
 *   1. Tell Vite's chokidar watcher to observe `public/docs/images/` too.
 *   2. On any `.svg` change/add inside that tree, invalidate every `.md` /
 *      `.mdx` module in the module graph plus any `astro:content` virtual
 *      module, then tell the connected browser to do a full reload. The
 *      next render re-runs remark, which re-reads the SVG fresh.
 *
 * Over-invalidation — all markdown, not only files that reference the
 * changed SVG — is intentional. Precise mapping would require cross-plugin
 * state between remark-inline-svg and this integration; for a small docs
 * site, blanket MD invalidation is cheap and keeps the code small.
 *
 * Build note
 * ----------
 * At build time `astro build` re-runs remark for every entry, so SVG
 * changes between builds are picked up without this integration. The
 * only exception is stale `.astro/data-store.json` state left from a
 * previous dev session — if you edit SVGs while dev is not running, run
 * `rm -f apps/marketing/.astro/data-store.json` once before the next
 * `astro build`.
 */
import { resolve } from "node:path";

const DEFAULT_DIR = "public/docs/images";

export default function inlineSvgWatch(options = {}) {
  const watchDir = options.dir ?? DEFAULT_DIR;

  return {
    name: "inline-svg-watch",
    hooks: {
      "astro:server:setup": ({ server, logger }) => {
        const absDir = resolve(process.cwd(), watchDir);
        server.watcher.add(absDir);

        const isWatchedSvg = (filePath) => {
          const norm = filePath.replace(/\\/g, "/");
          return norm.endsWith(".svg") && norm.includes("/" + watchDir.replace(/\\/g, "/") + "/");
        };

        const invalidate = (filePath) => {
          if (!isWatchedSvg(filePath)) return;
          const basename = filePath.split(/[\\/]/).pop();

          let count = 0;
          for (const mod of server.moduleGraph.idToModuleMap.values()) {
            const id = mod.id ?? "";
            if (id.endsWith(".md") || id.endsWith(".mdx") || id.includes("astro:content")) {
              server.moduleGraph.invalidateModule(mod);
              count++;
            }
          }
          logger.info(`SVG changed: ${basename} — invalidated ${count} markdown module(s)`);
          server.ws.send({ type: "full-reload" });
        };

        server.watcher.on("change", invalidate);
        server.watcher.on("add", invalidate);
      },
    },
  };
}
