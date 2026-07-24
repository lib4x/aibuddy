import { cn } from "@/lib/utils";

/**
 * "Miraptor" wordmark. Mirapt = Mira + Raptor, joined at "ra" — that pivot is
 * highlighted with the logo's blue→red gradient. Size via className (default
 * text-xl). Uses the Aubrey display face (--font-logo, single weight 400) — no
 * bold: it ships only 400, so font-bold would trigger distorting faux-bold.
 */
export function MiraptorWordmark({ className }: { className?: string }) {
  return (
    <span className={cn("font-logo text-2xl tracking-tight", className)}>
      Mi<span className="bg-gradient-to-r from-[#3db5e6] to-[#d8292f] bg-clip-text text-transparent">ra</span>ptor
    </span>
  );
}
