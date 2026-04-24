/**
 * Zapvol — brand etymology (single source of truth)
 *
 * Pronunciation: /ˈzæp.vɒl/ (IPA). Two syllables, stress on the first.
 *
 * Do NOT publish Chinese / other-language phonetic transliterations — Mandarin
 * has no native /v/ or /z/ so any approximation is lossy and invites inconsistent
 * variants across surfaces. Non-English readers read the IPA or the English form;
 * that is the canonical answer. React / Vue / Docker / Prisma all take this route.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The name is a TWO-AXIS model: Zap × Vol — velocity × autonomy.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * AXIS 1 — Zap (velocity, constant)
 *   The lightning bolt is not decoration. "Zap" is an assertion that every
 *   capability on the Vol axis happens at speeds humans can't match:
 *     - Volume   × Zap = large tasks processed with high concurrency + compaction
 *     - Volatile × Zap = new environments adapted to instantly (MCP hot-plug,
 *                        on-demand skill loading, runtime tool discovery)
 *     - Voluntary× Zap = perceive-judge-act loop runs streaming, in real-time,
 *                        not deliberated after the fact
 *
 * AXIS 2 — Vol (autonomy, three-stage progression)
 *   Traces agent-capability maturity from present reality to north-star
 *   trajectory. The order is structural — it encodes the product roadmap:
 *
 *     1. Volume    — handle large-scale, high-volume, long-context, multi-step
 *                    tasks (11 tools, three-tier compaction, resumable runs,
 *                    billing/credits)
 *     2. Volatile  — adapt across surfaces (Web / Desktop / Chrome extension),
 *                    sandboxes (Node / Daytona / E2B), MCP runtime tools,
 *                    on-demand skills, dynamic tool filtering
 *     3. Voluntary — perceive, judge, act on the user's behalf (self-planning,
 *                    subagent teams, BUA driving the logged-in browser,
 *                    cross-session memory, todo-driven self-closing)
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The product thesis is Zap × Vol: an agent that perceives, judges, and acts
 * on its own — all at lightning speed.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Both axes are load-bearing. Drop Zap and Zapvol collapses to "yet another
 * agent stack". Drop Vol and it collapses to "a fast tool". Product copy
 * across README, docs, hero sections, decks, and talks must preserve both.
 *
 * Rules for derived copy:
 *   - Do not invent a fourth V.
 *   - Do not reorder the Vol layers.
 *   - When unpacking Voluntary, use the triplet "perceive, judge, act"
 *     (感知、判断、行动) — not "plan, decide, act" — to preserve continuity
 *     with the stated vision.
 *   - When a surface has room for only ONE sentence, lead with the thesis
 *     ("an agent that perceives, judges, and acts on its own — at lightning
 *     speed"). When room permits, expand Zap × Vol into the two-axis map.
 */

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
 *
 * Container variants (entry-point icons — need visual weight against an external chrome):
 * - `apps/marketing/public/favicon.svg` + `favicon.ico` — white circle + green stroke + 65%-scaled green bolt
 *                                                         (browser tab context — small, thin chrome is fine)
 * - `apps/web/public/favicon.svg` + `favicon.ico`       — same as marketing
 * - `apps/bua/src/assets/logo.svg`                       — edge-to-edge green circle + 65%-scaled white bolt
 *                                                         (Chrome toolbar context — needs strong visual weight
 *                                                          at 16px; see @wxt-dev/auto-icons for rasterization)
 * - `apps/desktop/resources/icon.svg`                    — dark rounded-square + full-bleed bolt (Dock context)
 *
 * Bare-bolt variants (in-UI logos — host surface already provides a background):
 * - `apps/bua/public/zapvol.svg`                         — transparent + full-bleed bolt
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
