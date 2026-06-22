/**
 * remark-inline-svg — replace `![alt](/docs/images/xxx.svg)` with the inlined SVG content.
 *
 * Why: `<img>`-loaded SVGs are rendered in a restricted context where `@font-face url(...)`
 * requests are blocked by Chrome/Safari. The docs SVGs declare `font-family:
 * 'Source Code Pro Variable'` but do not embed their own `@font-face` (fontsource ships the
 * woff2 from `node_modules`, not `/public/fonts/`, so a self-contained reference would be
 * brittle). Inlining the SVG into the page's document — where the page-level `@font-face`
 * (loaded via fontsource in `globals.css`) is already registered — makes `<text>` pick up
 * Source Code Pro correctly. SVGs opened directly (outside the docs page) fall back to
 * `ui-monospace, monospace` — readable but not the branded face.
 *
 * Only absolute `/docs/images/...` paths are handled; any other image is left as-is.
 * Alt text is promoted to `role="img"` + `aria-label=` on the inlined `<svg>` for a11y.
 *
 * Dev-time dep tracking: this plugin reads SVG files via `readFileSync` at transform
 * time, which is invisible to Vite/Astro's module-graph dependency tracking. That means
 * editing an SVG alone wouldn't trigger re-transform. Paired integration
 * `inline-svg-watch.mjs` closes that gap — see the comment at the top of that file.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const PUBLIC_DIR = resolve(process.cwd(), "public");

export default function remarkInlineSvg() {
  return (tree) => walk(tree);
}

function walk(node) {
  if (!node.children || !Array.isArray(node.children)) return;
  for (let i = 0; i < node.children.length; i++) {
    const child = node.children[i];
    if (child.type === "image" && typeof child.url === "string" && isDocsSvg(child.url)) {
      const html = inlineSvg(child.url, child.alt ?? "");
      if (html) {
        node.children[i] = { type: "html", value: html };
        continue;
      }
    }
    walk(child);
  }
}

function isDocsSvg(url) {
  // Same-origin, absolute path pointing at a docs diagram.
  return url.startsWith("/docs/images/") && url.endsWith(".svg");
}

function inlineSvg(url, alt) {
  try {
    const filePath = resolve(PUBLIC_DIR, "." + url);
    let svg = readFileSync(filePath, "utf-8");
    // Strip a leading XML declaration if present — safe to drop when inlined into HTML.
    svg = svg.replace(/^\s*<\?xml[^?]*\?>\s*/, "");
    // Promote markdown alt → a11y attributes on the root <svg>. Inject once, at the
    // first `<svg` occurrence (the document root).
    const a11y = alt ? ` role="img" aria-label="${escapeAttr(alt)}"` : ` role="img" aria-hidden="true"`;
    svg = svg.replace(/<svg\b/, `<svg${a11y}`);
    return svg;
  } catch {
    // File missing — leave the original image node untouched by returning null.
    return null;
  }
}

function escapeAttr(s) {
  return s.replace(/[&"<>]/g, (c) => ({ "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" })[c]);
}
