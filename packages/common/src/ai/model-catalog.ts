import type { ModelTier, ReasoningEffort } from "../types/ai";

/**
 * Platform model catalog — the SINGLE source of truth for the built-in models,
 * shared by the server DB seed (`apps/server/scripts/db-seed.ts`) and the desktop
 * first-run seed (`apps/desktop/src/main/db/init.ts`). Keeping one list here stops
 * the two platforms drifting.
 *
 * `gatewayModelId` is a server/gateway-only concept; desktop is BYOK (calls the
 * provider directly with the user's key) and ignores it. On desktop every model is
 * usable once the user adds an API key for its `provider`.
 */
export interface CatalogModel {
  slug: string;
  name: string;
  description?: string;
  provider: string;
  gatewayModelId: string;
  providers: string[];
  contextWindow: number;
  maxOutput: number;
  inputPrice: number;
  outputPrice: number;
  threshold: number;
  minTier: ModelTier;
  capabilities: Record<string, boolean>;
  reasoningEffort?: ReasoningEffort;
  enabled: boolean;
  sortOrder: number;
}

export const MODEL_CATALOG: CatalogModel[] = [
  {
    slug: "claude-sonnet-5",
    name: "Anthropic: Claude Sonnet 5",
    description:
      "Sonnet 5 is Anthropic's most capable Sonnet-class model, with frontier performance across coding, agents, and professional work. It supports adaptive thinking with selectable reasoning effort levels (low, medium, high, max,...",
    provider: "anthropic",
    gatewayModelId: "anthropic/claude-sonnet-5",
    providers: ["anthropic"],
    contextWindow: 1000000,
    maxOutput: 128000,
    inputPrice: 2,
    outputPrice: 10,
    threshold: 0.8,
    minTier: "lite",
    capabilities: { tools: true },
    enabled: true,
    sortOrder: 0,
  },
  {
    slug: "gemini-3.6-flash",
    name: "Google: Gemini 3.6 Flash",
    description:
      "Gemini 3.6 Flash is a high-efficiency model from Google for coding, agentic workflows, and web and app development. It is designed to produce polished outputs with fewer unnecessary edits and...",
    provider: "google",
    gatewayModelId: "google/gemini-3.6-flash",
    providers: ["x-ai"],
    contextWindow: 1048576,
    maxOutput: 65536,
    inputPrice: 1.5,
    outputPrice: 7.5,
    threshold: 0.65,
    minTier: "lite",
    capabilities: { tools: true },
    enabled: true,
    sortOrder: 0,
  },
  {
    slug: "kimi-k3",
    name: "MoonshotAI: Kimi K3",
    description:
      "Kimi K3 is a 2.8T parameter open-weight multimodal reasoning model from Moonshot AI. It is suited for complex coding, knowledge work, and long-horizon agentic workflows, and is particularly strong at...",
    provider: "moonshotai",
    gatewayModelId: "moonshotai/kimi-k3",
    providers: ["moonshotai"],
    contextWindow: 1048576,
    maxOutput: 4096,
    inputPrice: 3,
    outputPrice: 15,
    threshold: 0.8,
    minTier: "lite",
    capabilities: { tools: true },
    enabled: true,
    sortOrder: 0,
  },
  {
    slug: "qwen3.7-plus",
    name: "Qwen: Qwen3.7 Plus",
    description:
      "Qwen3.7-Plus is a cost-effective model in Alibaba's Qwen3.7 series. It supports text and image input with text output, building on the series' text capabilities with a comprehensive upgrade to its...",
    provider: "alibaba",
    gatewayModelId: "alibaba/qwen3.7-plus",
    providers: ["qwen"],
    contextWindow: 1000000,
    maxOutput: 65536,
    inputPrice: 0.32,
    outputPrice: 1.28,
    threshold: 0.8,
    minTier: "lite",
    capabilities: { tools: true },
    enabled: true,
    sortOrder: 0,
  },
  {
    slug: "minimax-m3",
    name: "MiniMax: MiniMax M3",
    description:
      "MiniMax-M3 is a multimodal foundation model from MiniMax. It supports text, image, and video inputs with text output, a 1M-token context window, and is suited for long-horizon agentic work, coding,...",
    provider: "minimax",
    gatewayModelId: "minimax/minimax-m3",
    providers: ["minimax"],
    contextWindow: 1048576,
    maxOutput: 512000,
    inputPrice: 0.3,
    outputPrice: 1.2,
    threshold: 0.8,
    minTier: "lite",
    capabilities: { tools: true },
    reasoningEffort: "provider-default",
    enabled: true,
    sortOrder: 1,
  },
  {
    slug: "gpt-5.4",
    name: "OpenAI: GPT-5.4",
    description:
      "GPT-5.4 is OpenAI’s latest frontier model, unifying the Codex and GPT lines into a single system. It features a 1M+ token context window (922K input, 128K output) with support for text and image inputs, enabling high-context reasoning, coding, and multimodal analysis within the same workflow.\n\nThe model delivers improved performance in coding, document understanding, tool use, and instruction following. It is designed as a strong default for both general-purpose tasks and software engineering, capable of generating production-quality code, synthesizing information across multiple sources, and executing complex multi-step workflows with fewer iterations and greater token efficiency.",
    provider: "openai",
    gatewayModelId: "openai/gpt-5.4",
    providers: ["openai"],
    contextWindow: 1050000,
    maxOutput: 128000,
    inputPrice: 2.5,
    outputPrice: 15,
    threshold: 0.8,
    minTier: "lite",
    capabilities: { tools: true },
    enabled: true,
    sortOrder: 10,
  },
  {
    slug: "gpt-5.6-terra",
    name: "OpenAI: GPT-5.6 Terra",
    description:
      "GPT-5.6 Terra is a balanced model in OpenAI's GPT-5.6 series, positioned between the flagship Sol tier and the cost-efficient Luna tier. It is suited for everyday coding, reasoning, and agentic...",
    provider: "openai",
    gatewayModelId: "openai/gpt-5.6-terra",
    providers: ["openai"],
    contextWindow: 1050000,
    maxOutput: 128000,
    inputPrice: 2.5,
    outputPrice: 15,
    threshold: 0.8,
    minTier: "lite",
    capabilities: { tools: true },
    enabled: true,
    sortOrder: 10,
  },
  {
    slug: "gpt-5.6-luna",
    name: "OpenAI: GPT-5.6 Luna",
    description:
      "GPT-5.6 Luna is a fast, cost-efficient model in OpenAI's GPT-5.6 series. It is suited for high-volume, latency-sensitive tasks such as chat, classification, and lightweight agentic workflows, providing capable reasoning for...",
    provider: "openai",
    gatewayModelId: "openai/gpt-5.6-luna",
    providers: ["openai", "azure"],
    contextWindow: 1050000,
    maxOutput: 128000,
    inputPrice: 1,
    outputPrice: 6,
    threshold: 0.8,
    minTier: "lite",
    capabilities: { tools: true, vision: true },
    enabled: true,
    sortOrder: 11,
  },
  {
    slug: "gpt-5.6-sol",
    name: "OpenAI: GPT-5.6 Sol",
    description:
      "GPT-5.6 Sol is the flagship model in OpenAI's GPT-5.6 series. It is suited for complex reasoning, coding, and agentic workflows, and is particularly strong at command-line and multi-step coding tasks...",
    provider: "openai",
    gatewayModelId: "openai/gpt-5.6-sol",
    providers: ["openai"],
    contextWindow: 1050000,
    maxOutput: 128000,
    inputPrice: 5,
    outputPrice: 30,
    threshold: 0.8,
    minTier: "lite",
    capabilities: { tools: true },
    enabled: true,
    sortOrder: 12,
  },
  {
    slug: "claude-opus-4.6",
    name: "Anthropic: Claude Opus 4.6",
    description:
      "Opus 4.6 is Anthropic’s strongest model for coding and long-running professional tasks. It is built for agents that operate across entire workflows rather than single prompts, making it especially effective...",
    provider: "anthropic",
    gatewayModelId: "anthropic/claude-opus-4.6",
    providers: ["anthropic", "azure", "google", "amazon-bedrock"],
    contextWindow: 1000000,
    maxOutput: 128000,
    inputPrice: 5,
    outputPrice: 25,
    threshold: 0.8,
    minTier: "lite",
    capabilities: { tools: true, vision: true },
    enabled: true,
    sortOrder: 20,
  },
  {
    slug: "claude-opus-4.7",
    name: "Anthropic: Claude Opus 4.7",
    description:
      "Opus 4.7 is the next generation of Anthropic's Opus family, built for long-running, asynchronous agents. Building on the coding and agentic strengths of Opus 4.6, it delivers stronger performance on...",
    provider: "anthropic",
    gatewayModelId: "anthropic/claude-opus-4.7",
    providers: ["anthropic", "azure", "google", "amazon-bedrock"],
    contextWindow: 1000000,
    maxOutput: 128000,
    inputPrice: 5,
    outputPrice: 25,
    threshold: 0.8,
    minTier: "lite",
    capabilities: { tools: true, vision: true },
    enabled: true,
    sortOrder: 20,
  },
  {
    slug: "claude-sonnet-4.6",
    name: "Anthropic: Claude Sonnet 4.6",
    description:
      "Sonnet 4.6 is Anthropic's most capable Sonnet-class model yet, with frontier performance across coding, agents, and professional work. It excels at iterative development, complex codebase navigation, end-to-end project management with...",
    provider: "anthropic",
    gatewayModelId: "anthropic/claude-sonnet-4.6",
    providers: ["anthropic", "azure", "google", "amazon-bedrock"],
    contextWindow: 1000000,
    maxOutput: 128000,
    inputPrice: 3,
    outputPrice: 15,
    threshold: 0.8,
    minTier: "lite",
    capabilities: { tools: true, vision: true },
    enabled: true,
    sortOrder: 21,
  },
  {
    slug: "gemini-3.5-flash-lite",
    name: "Google: Gemini 3.5 Flash-Lite",
    description:
      "Gemini 3.5 Flash-Lite is a high-efficiency model from Google with upgraded agentic capabilities. It is suited for subagents that execute focused tasks within complex, multi-agent workflows.",
    provider: "google",
    gatewayModelId: "google/gemini-3.5-flash-lite",
    providers: ["xai"],
    contextWindow: 1048576,
    maxOutput: 65536,
    inputPrice: 0.3,
    outputPrice: 2.5,
    threshold: 0.85,
    minTier: "lite",
    capabilities: { tools: true, reasoning: true },
    enabled: true,
    sortOrder: 41,
  },
];
