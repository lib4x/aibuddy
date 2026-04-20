import {
  ZAPVOL_BOLT_HIGHLIGHT_D,
  ZAPVOL_BOLT_SHADOW_D,
  ZAPVOL_LOGO_VIEWBOX,
} from "@zapvol/common";

import { cn } from "@/lib/utils";

export interface ZapvolLogoProps {
  className?: string;
  animated?: boolean;
}

/**
 * Brand bolt. Fill colors come from CSS vars (`--zapvol-lightning{,-highlight}`)
 * defined in `styles/theme/themes.css` — kept consistent across themes for
 * brand recognition. Path data lives in `@zapvol/common` (single source of truth).
 */
export function ZapvolLogo({ className, animated = false }: ZapvolLogoProps) {
  return (
    <svg
      viewBox={ZAPVOL_LOGO_VIEWBOX}
      className={cn("zapvol-logo", animated && "animate-lightning", className)}
      aria-label="Zapvol"
    >
      <path d={ZAPVOL_BOLT_SHADOW_D} fill="currentColor" />
      <path d={ZAPVOL_BOLT_HIGHLIGHT_D} fill="var(--zapvol-lightning-highlight)" />
    </svg>
  );
}
