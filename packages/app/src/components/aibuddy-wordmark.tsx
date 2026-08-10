import { cn } from "@/lib/utils";

/**
 * "aibuddy" wordmark — all lowercase, matching the aibuddy.day domain (the brand's
 * canonical form). Rendered as one uniform ink color (inherits currentColor, so it
 * stays theme-aware). Size via className (default text-2xl). Uses the Outfit display
 * face (--font-logo, variable wght axis) at medium weight for a touch of logo presence.
 */
export function AibuddyWordmark({ className }: { className?: string }) {
  return <span className={cn("font-logo text-2xl font-medium tracking-tight", className)}>aibuddy</span>;
}
