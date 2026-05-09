import type { FieldColor } from "@zapvol/common";

/**
 * Tailwind class maps for kanban field color tokens. Single source for the
 * three visual treatments badge fields use:
 *   - `chip`: full chip pill (bg + text) — used in dropdown items
 *   - `dot`:  small colored dot — used inside select triggers
 *   - `solid`: solid bg + dimmed text — used for card-level badges
 */
export const badgeChipClasses: Record<FieldColor, string> = {
  primary: "bg-primary/10 text-primary",
  success: "bg-success/10 text-success",
  warning: "bg-warning/10 text-warning",
  destructive: "bg-destructive/10 text-destructive",
  muted: "bg-muted text-muted-foreground",
};

export const badgeDotClasses: Record<FieldColor, string> = {
  primary: "bg-primary",
  success: "bg-success",
  warning: "bg-warning",
  destructive: "bg-destructive",
  muted: "bg-muted-foreground/40",
};
