/**
 * Rebuild favicon.ico from the canonical favicon.svg.
 *
 * Source of truth: apps/marketing/public/favicon.svg
 * Targets:         apps/marketing/public/favicon.ico
 *                  apps/web/public/favicon.ico  (same brand, shared file)
 *
 * Rasterizes the SVG at 16/32/48 px (the standard ICO frame set browsers /
 * Windows shell pick from) via @resvg/resvg-js, then packs the PNG buffers
 * into a single ICO container via png-to-ico.
 *
 * Run on demand after editing favicon.svg:
 *     pnpm --filter=marketing gen:favicon
 */
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import pngToIco from "png-to-ico";

const __dirname = dirname(fileURLToPath(import.meta.url));
const marketingRoot = join(__dirname, "..");
const repoRoot = join(marketingRoot, "..", "..");

const svgPath = join(marketingRoot, "public", "favicon.svg");
const targets = [join(marketingRoot, "public", "favicon.ico"), join(repoRoot, "apps", "web", "public", "favicon.ico")];

const svgContent = await readFile(svgPath);

const sizes = [16, 32, 48];
const pngBuffers = sizes.map((size) => {
  const resvg = new Resvg(svgContent, {
    fitTo: { mode: "width", value: size },
    background: "rgba(0, 0, 0, 0)",
  });
  return resvg.render().asPng();
});

const ico = await pngToIco(pngBuffers);

for (const target of targets) {
  await writeFile(target, ico);
  console.log(`OK wrote ${target.replace(/\\/g, "/")} (${ico.length} bytes)`);
}
