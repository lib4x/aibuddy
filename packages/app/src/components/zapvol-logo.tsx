import { cn } from "@/lib/utils";

export interface ZapvolLogoProps {
  className?: string;
  animated?: boolean;
}

// Z (zap) letterform — straight-line polygon, no curves.
const Z_D = "M40,0 L118,0 L118,32 L54,111 L100,111 L94,143 L14,143 L14,111 L78,32 L14,32 Z";

// Brand mark: Z + three ascending volatility bars (green ramp). Landscape (200×150) —
// size via height (`h-7 w-auto`), not square `size-*`. The Z follows the theme foreground
// (currentColor); bars use the green ramp with hero bound to the accent (#16a34a light /
// #4ade80 dark), matching the web/marketing mark. Dark variants flip via the `.dark` class.
export function ZapvolLogo({ className, animated = false }: ZapvolLogoProps) {
  return (
    <svg
      viewBox="0 0 200 150"
      className={cn("zapvol-logo text-foreground", animated && "animate-lightning", className)}
      xmlns="http://www.w3.org/2000/svg"
      aria-label="Zapvol"
    >
      <path fill="currentColor" d={Z_D} />
      <polygon className="fill-[#86efac] dark:fill-[#166534]" points="102,99 126,99 118,143 94,143" />
      <polygon className="fill-[#22c55e]" points="132,57 156,57 148,143 124,143" />
      <polygon className="fill-[#16a34a] dark:fill-[#4ade80]" points="162,17 186,17 178,143 154,143" />
    </svg>
  );
}
