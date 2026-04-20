/**
 * Zapvol brand constants — single source of truth for the logo.
 *
 * Path data is the "zap bolt" glyph, identical across every surface.
 * Color palette is Tailwind green (600 primary / 400 highlight).
 *
 * Consumers:
 * - `packages/app/src/components/zapvol-logo.tsx` — React component
 * - `apps/marketing/src/components/Nav.astro` + `DocsLayout.astro` — Astro inline SVG
 *
 * Standalone SVG files (hand-synced — grep for BRAND_COLOR_SHADOW hex after any change):
 * - `apps/marketing/public/favicon.svg` + `favicon.ico`
 * - `apps/web/public/favicon.svg` + `favicon.ico`
 * - `apps/desktop/resources/icon.svg` (+ `.ico` needs external tool to rasterize)
 * - `apps/bua/src/assets/logo.svg` (source for `@wxt-dev/auto-icons`)
 * - `apps/bua/public/zapvol.svg`
 */

/** Zap bolt — back / shadow layer path (darker green). */
export const ZAPVOL_BOLT_SHADOW_D =
  "M697.576 58.344a21.18 21.18 0 0 0-36.528-17.68L197.14 548.272a26.252 26.252 0 0 0 19.384 43.968H380.96l-61.316 374.708a20.04 20.04 0 0 0 34.436 16.904l472.372-506.576a27.096 27.096 0 0 0-19.82-45.584H636.96l60.616-373.348z";

/** Zap bolt — front / highlight layer path (lighter green). */
export const ZAPVOL_BOLT_HIGHLIGHT_D =
  "M661.048 40.664a21.168 21.168 0 0 1 19.736-6.488l-243.824 397.516h184.156a27.108 27.108 0 0 1 23.244 41.036L334.512 989.616a20.04 20.04 0 0 1-14.868-22.668L380.96 592.24H216.524a26.252 26.252 0 0 1-19.384-43.968L661.048 40.664z";

/** SVG root attrs shared by every full-logo render. */
export const ZAPVOL_LOGO_VIEWBOX = "0 0 1024 1024";

/**
 * Brand palette — Tailwind green.
 * Keep in sync with:
 * - `packages/app/src/styles/theme/themes.css` → `--zapvol-lightning{,-highlight}`
 * - `apps/marketing/src/globals.css` → `--color-accent{,-hover}` + `.logo-shadow` + `.logo-face`
 */
export const BRAND_COLOR_SHADOW = "#16a34a"; // Tailwind green-600
export const BRAND_COLOR_HIGHLIGHT = "#4ade80"; // Tailwind green-400
export const BRAND_COLOR_SHADOW_HOVER = "#15803d"; // Tailwind green-700
