import type { CSSProperties } from "react";

import type { FieldColor } from "@aibuddy/common";

/**
 * Inline-style helpers for the 5 kanban field color tokens (primary / success
 * / warning / destructive / muted).
 *
 * Why inline `style` instead of Tailwind utility classes — under some dev-mode
 * incremental caches, `bg-success` / `bg-warning` (referenced only via
 * record-literal lookups, not as JSX-inlined class strings) intermittently
 * fail to make it into the generated CSS. Green / orange surfaces then render
 * as transparent, looking broken. Writing CSS variables directly via these
 * helpers bypasses the utility-generation pipeline entirely and is therefore
 * deterministic regardless of dev cache state.
 *
 * Use:
 *   <span style={fieldDotStyle("success")} className="size-2 rounded-full" />
 *   <Badge style={fieldChipStyle(option.color)} className="text-xs">…</Badge>
 */

const fieldColorVar: Record<FieldColor, string> = {
  primary: "var(--primary)",
  // `info` (blue) + `purple` are distinct hues, not semantic states — they
  // exist so a pipeline's stages can span a full cold→warm spectrum instead of
  // collapsing onto `primary` (which is near-black under the mono theme) and
  // colliding. Both pull raw hue tokens from tokens.css.
  info: "var(--token-blue-500)",
  success: "var(--success)",
  warning: "var(--warning)",
  purple: "var(--token-purple-500)",
  destructive: "var(--destructive)",
  muted: "var(--muted-foreground)",
};

/**
 * Solid filled dot (color-picker swatch / stage indicator). `muted` dims to
 * 60% so it reads as a neutral choice rather than a strong gray dot.
 */
export function fieldDotStyle(color: FieldColor): CSSProperties {
  return {
    backgroundColor: fieldColorVar[color],
    opacity: color === "muted" ? 0.6 : 1,
  };
}

/**
 * Soft tinted chip (column-header avatar + stage icon trigger + badge field
 * rendering). Uses `color-mix` to produce ~18% alpha background while keeping
 * the foreground at full strength — equivalent to the Tailwind
 * `bg-{color}/15 text-{color}` pattern, but works deterministically.
 */
export function fieldChipStyle(color: FieldColor): CSSProperties {
  if (color === "muted") {
    return {
      backgroundColor: "var(--muted)",
      color: "var(--muted-foreground)",
    };
  }
  return {
    backgroundColor: `color-mix(in oklch, ${fieldColorVar[color]} 18%, transparent)`,
    color: fieldColorVar[color],
  };
}
