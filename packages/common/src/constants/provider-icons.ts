/**
 * Provider brand icon + color registry.
 *
 * Single source of truth for all provider visual identity.
 * Used by API keys, model lists, MCP servers, model selector, etc.
 */

export interface ProviderBrand {
  /** Brand color (hex) for icon tinting */
  color: string;
  /** Light background color (Tailwind class) */
  bg: string;
  /** models.dev logo slug when it differs from the provider id (e.g. ai-gateway is a Vercel product → "vercel"). */
  logo?: string;
}

/**
 * Brand registry — maps provider id to visual identity.
 *
 * Colors are sourced from official brand guidelines.
 * bg uses Tailwind arbitrary values for exact brand color matching.
 */
export const PROVIDER_BRANDS: Record<string, ProviderBrand> = {
  // ── Tier 1: Native SDK providers ──
  openai: { color: "#171717", bg: "bg-[#171717]/10" },
  anthropic: { color: "#C4845C", bg: "bg-[#C4845C]/12" },
  google: { color: "#4285F4", bg: "bg-[#4285F4]/10" },
  xai: { color: "#171717", bg: "bg-[#171717]/10" },

  // ── Tier 2: OpenAI-compatible providers ──
  deepseek: { color: "#4D6BFE", bg: "bg-[#4D6BFE]/10" },
  mistral: { color: "#E09B13", bg: "bg-[#E09B13]/12" },
  groq: { color: "#F55036", bg: "bg-[#F55036]/10" },
  together: { color: "#3C46FF", bg: "bg-[#3C46FF]/10" },
  fireworks: { color: "#FF6F00", bg: "bg-[#FF6F00]/10" },
  minimax: { color: "#1A1A2E", bg: "bg-[#1A1A2E]/8" },
  qwen: { color: "#615CED", bg: "bg-[#615CED]/10", logo: "alibaba" },
  doubao: { color: "#1664FF", bg: "bg-[#1664FF]/10" },
  zhipu: { color: "#3859FF", bg: "bg-[#3859FF]/10", logo: "zhipuai" },
  meta: { color: "#0668E1", bg: "bg-[#0668E1]/10" },

  // ── Gateways / Platforms ──
  "ai-gateway": { color: "#000000", bg: "bg-[#000000]/8", logo: "vercel" },
  openrouter: { color: "#6366F1", bg: "bg-[#6366F1]/10" },

  // ── MCP / Third-party services ──
  github: { color: "#181717", bg: "bg-[#181717]/8" },
  slack: { color: "#4A154B", bg: "bg-[#4A154B]/10" },
  notion: { color: "#000000", bg: "bg-[#000000]/8" },
  linear: { color: "#5E6AD2", bg: "bg-[#5E6AD2]/10" },
  supabase: { color: "#3FCF8E", bg: "bg-[#3FCF8E]/12" },
};

/** Get brand info for a provider. Falls back to a neutral style. */
export function getProviderBrand(providerId: string): ProviderBrand {
  return (
    PROVIDER_BRANDS[providerId] ?? {
      color: "currentColor",
      bg: "bg-muted",
    }
  );
}

/** models.dev logo slug for a provider — the brand's `logo` override, or the id itself. */
export function getProviderLogoSlug(providerId: string): string {
  return PROVIDER_BRANDS[providerId]?.logo ?? providerId;
}
