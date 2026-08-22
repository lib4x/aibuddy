/**
 * Provider brand icon — renders logo from models.dev with tinted background.
 */

import { getProviderBrand, getProviderLogoSlug } from "@aibuddy/common";

import { cn } from "@/lib/utils";

export interface ProviderIconProps {
  /** Provider id (e.g. "openai", "anthropic") */
  provider: string;
  /** Container size variant */
  size?: "sm" | "default" | "lg";
  /** Drop the tinted brand background — render just the logo (for dense lists). */
  bare?: boolean;
  className?: string;
}

const SIZE_CONFIG = {
  sm: { container: "size-7 rounded-md", img: "size-3.5" },
  default: { container: "size-9 rounded-md", img: "size-4.5" },
  lg: { container: "size-10 rounded-md", img: "size-5" },
};

export function ProviderIcon({ provider, size = "default", bare = false, className }: ProviderIconProps) {
  const brand = getProviderBrand(provider);
  const config = SIZE_CONFIG[size];

  return (
    <div className={cn("flex shrink-0 items-center justify-center", !bare && brand.bg, config.container, className)}>
      <img
        alt={`${provider} logo`}
        className={cn(config.img, "dark:invert")}
        src={`https://models.dev/logos/${getProviderLogoSlug(provider)}.svg`}
      />
    </div>
  );
}
