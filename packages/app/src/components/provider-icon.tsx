/**
 * Provider brand icon — renders with official brand color + tinted background.
 */

import { Icon } from "@iconify/react";

import { getProviderBrand } from "@zapvol/common";

import { cn } from "@/lib/utils";

export interface ProviderIconProps {
  /** Provider id (e.g. "openai", "anthropic") */
  provider: string;
  /** Override iconify icon name */
  icon?: string;
  /** Container size variant */
  size?: "sm" | "default" | "lg";
  className?: string;
}

const SIZE_CONFIG = {
  sm: { container: "size-7 rounded-md", icon: "size-3.5" },
  default: { container: "size-9 rounded-lg", icon: "size-4.5" },
  lg: { container: "size-10 rounded-xl", icon: "size-5" },
};

export function ProviderIcon({ provider, icon, size = "default", className }: ProviderIconProps) {
  const brand = getProviderBrand(provider);
  const config = SIZE_CONFIG[size];

  return (
    <div className={cn("flex shrink-0 items-center justify-center", brand.bg, config.container, className)}>
      <Icon icon={icon ?? brand.icon} className={config.icon} style={{ color: brand.color }} />
    </div>
  );
}
