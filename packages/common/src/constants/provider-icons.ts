/**
 * Provider brand icon + color registry.
 *
 * Single source of truth for all provider visual identity.
 * Used by API keys, model lists, MCP servers, model selector, etc.
 */

export interface ProviderBrand {
  /** Iconify icon name (simple-icons:* or fallback) */
  icon: string;
  /** Brand color (hex) for icon tinting */
  color: string;
  /** Light background color (Tailwind class) */
  bg: string;
}

/**
 * Brand registry — maps provider id to visual identity.
 *
 * Colors are sourced from official brand guidelines.
 * bg uses Tailwind arbitrary values for exact brand color matching.
 */
export const PROVIDER_BRANDS: Record<string, ProviderBrand> = {
  // ── Tier 1: Native SDK providers ──
  openai: {
    icon: "simple-icons:openai",
    color: "#171717",
    bg: "bg-[#171717]/10",
  },
  anthropic: {
    icon: "simple-icons:anthropic",
    color: "#C4845C",
    bg: "bg-[#C4845C]/12",
  },
  google: {
    icon: "simple-icons:google",
    color: "#4285F4",
    bg: "bg-[#4285F4]/10",
  },
  xai: {
    icon: "simple-icons:x",
    color: "#171717",
    bg: "bg-[#171717]/10",
  },

  // ── Tier 2: OpenAI-compatible providers ──
  deepseek: {
    icon: "simple-icons:deepseek",
    color: "#4D6BFE",
    bg: "bg-[#4D6BFE]/10",
  },
  mistral: {
    icon: "simple-icons:mistral",
    color: "#E09B13",
    bg: "bg-[#E09B13]/12",
  },
  groq: {
    icon: "simple-icons:groq",
    color: "#F55036",
    bg: "bg-[#F55036]/10",
  },
  together: {
    icon: "simple-icons:togetherai",
    color: "#3C46FF",
    bg: "bg-[#3C46FF]/10",
  },
  fireworks: {
    icon: "simple-icons:fireship",
    color: "#FF6F00",
    bg: "bg-[#FF6F00]/10",
  },
  minimax: {
    icon: "simple-icons:minimax",
    color: "#1A1A2E",
    bg: "bg-[#1A1A2E]/8",
  },
  meta: {
    icon: "simple-icons:meta",
    color: "#0668E1",
    bg: "bg-[#0668E1]/10",
  },

  // ── Gateways / Platforms ──
  "ai-gateway": {
    icon: "simple-icons:vercel",
    color: "#000000",
    bg: "bg-[#000000]/8",
  },
  openrouter: {
    icon: "simple-icons:openrouter",
    color: "#6366F1",
    bg: "bg-[#6366F1]/10",
  },

  // ── MCP / Third-party services ──
  github: {
    icon: "simple-icons:github",
    color: "#181717",
    bg: "bg-[#181717]/8",
  },
  slack: {
    icon: "simple-icons:slack",
    color: "#4A154B",
    bg: "bg-[#4A154B]/10",
  },
  notion: {
    icon: "simple-icons:notion",
    color: "#000000",
    bg: "bg-[#000000]/8",
  },
  linear: {
    icon: "simple-icons:linear",
    color: "#5E6AD2",
    bg: "bg-[#5E6AD2]/10",
  },
  supabase: {
    icon: "simple-icons:supabase",
    color: "#3FCF8E",
    bg: "bg-[#3FCF8E]/12",
  },
};

/** Get brand info for a provider. Falls back to a neutral style. */
export function getProviderBrand(providerId: string): ProviderBrand {
  return (
    PROVIDER_BRANDS[providerId] ?? {
      icon: "mdi:cube-outline",
      color: "currentColor",
      bg: "bg-muted",
    }
  );
}
