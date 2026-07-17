import { cn } from "@/lib/utils";

export interface ZapvolLogoProps {
  className?: string;
}

// Miraptor mark: an "M" whose middle stroke dips into a downward arrowhead.
// Monochrome and single-color, so it paints in `currentColor` — it inherits the
// surrounding foreground and is theme-aware for free (dark ink in light theme,
// light ink in dark theme). Non-square (444×378) — size via height (`h-6 w-auto`).
export function ZapvolLogo({ className }: ZapvolLogoProps) {
  return (
    <svg
      viewBox="34 86 444 378"
      className={cn("text-foreground", className)}
      xmlns="http://www.w3.org/2000/svg"
      aria-label="Miraptor"
    >
      <path
        d="M70 428 V122 L256 320 L442 122 V428"
        fill="none"
        stroke="currentColor"
        strokeWidth={72}
        strokeLinejoin="miter"
        strokeLinecap="butt"
      />
      <path d="M208 320 L256 456 L304 320 Z" fill="currentColor" />
    </svg>
  );
}
