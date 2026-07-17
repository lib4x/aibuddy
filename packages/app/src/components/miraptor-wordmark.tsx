import { cn } from "@/lib/utils";

/**
 * "Miraptor" wordmark. Mirapt = Mira + Raptor, joined at "ra" — that pivot is
 * highlighted with the logo's blue→red gradient. Size via className (default
 * text-xl); font weight/family fixed so the mark reads consistently.
 */
export function MiraptorWordmark({ className }: { className?: string }) {
  return (
    <span className={cn("font-sans text-xl font-bold tracking-tight", className)}>
      Mi<span className="bg-gradient-to-r from-[#3db5e6] to-[#d8292f] bg-clip-text text-transparent">ra</span>ptor
    </span>
  );
}
