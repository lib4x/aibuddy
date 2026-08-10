import { cn } from "@/lib/utils";

export interface AibuddyLogoProps {
  className?: string;
}

// aibuddy mark: two overlapping circles — one solid, one outlined — the "buddy"
// pairing. Monochrome and single-color, so it paints in `currentColor` — it
// inherits the surrounding foreground and is theme-aware for free (dark ink in
// light theme, light ink in dark theme). Non-square (36×24) — size via height
// (`h-6 w-auto`).
export function AibuddyLogo({ className }: AibuddyLogoProps) {
  return (
    <svg
      viewBox="0 0 36 24"
      className={cn("text-foreground", className)}
      xmlns="http://www.w3.org/2000/svg"
      aria-label="aibuddy"
    >
      <circle cx={12} cy={12} r={10} fill="currentColor" />
      <circle cx={24} cy={12} r={10} fill="none" stroke="currentColor" strokeWidth={2.5} />
    </svg>
  );
}
