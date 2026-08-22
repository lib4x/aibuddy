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
    slug: "minimax-m2.5",
    name: "MiniMax: MiniMax M2.5",
    description:
      "MiniMax-M2.5 is a SOTA large language model designed for real-world productivity. Trained in a diverse range of complex real-world digital working environments, M2.5 builds upon the coding expertise of M2.1 to extend into general office work, reaching fluency in generating and operating Word, Excel, and Powerpoint files, context switching between diverse software environments, and working across different agent and human teams. Scoring 80.2% on SWE-Bench Verified, 51.3% on Multi-SWE-Bench, and 76.3% on BrowseComp, M2.5 is also more token efficient than previous generations, having been trained to optimize its actions and output through planning.",
    provider: "minimax",
    gatewayModelId: "minimax/minimax-m2.5",
    providers: ["minimax"],
    contextWindow: 196608,
    maxOutput: 65536,
    inputPrice: 0.19,
    outputPrice: 1.15,
    threshold: 0.9,
    minTier: "lite",
    capabilities: { tools: true },
    enabled: true,
    sortOrder: 0,
  },
  {
    slug: "minimax-m2.7",
    name: "MiniMax: MiniMax M2.7",
    description:
      "MiniMax-M2.7 is a next-generation large language model designed for autonomous, real-world productivity and continuous improvement. Built to actively participate in its own evolution, M2.7 integrates advanced agentic capabilities through multi-agent collaboration, enabling it to plan, execute, and refine complex tasks across dynamic environments.\n\nTrained for production-grade performance, M2.7 handles workflows such as live debugging, root cause analysis, financial modeling, and full document generation across Word, Excel, and PowerPoint. It delivers strong results on benchmarks including 56.2% on SWE-Pro and 57.0% on Terminal Bench 2, while achieving a 1495 ELO on GDPval-AA, setting a new standard for multi-agent systems operating in real-world digital workflows.",
    provider: "minimax",
    gatewayModelId: "minimax/minimax-m2.7",
    providers: ["minimax"],
    contextWindow: 204800,
    maxOutput: 131072,
    inputPrice: 0.3,
    outputPrice: 1.2,
    threshold: 0.8,
    minTier: "lite",
    capabilities: { tools: true },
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
    slug: "gpt-5.4-mini",
    name: "OpenAI: GPT-5 Mini",
    description:
      "GPT-5 Mini is a compact version of GPT-5, designed to handle lighter-weight reasoning tasks. It provides the same instruction-following and safety-tuning benefits as GPT-5, but with reduced latency and cost. GPT-5 Mini is the successor to OpenAI's o4-mini model.",
    provider: "openai",
    gatewayModelId: "openai/gpt-5-mini",
    providers: ["openai", "azure"],
    contextWindow: 400000,
    maxOutput: 128000,
    inputPrice: 0.25,
    outputPrice: 2,
    threshold: 0.8,
    minTier: "lite",
    capabilities: { tools: true, vision: true },
    enabled: true,
    sortOrder: 11,
  },
  {
    slug: "gpt-5.4-pro",
    name: "GPT-5.4 Pro",
    provider: "openai",
    gatewayModelId: "openai/gpt-5.4-pro",
    providers: ["openai"],
    contextWindow: 1050000,
    maxOutput: 128000,
    inputPrice: 30,
    outputPrice: 180,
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
    slug: "claude-haiku-4.5",
    name: "Anthropic: Claude Haiku 4.5",
    description:
      "Claude Haiku 4.5 is Anthropic’s fastest and most efficient model, delivering near-frontier intelligence at a fraction of the cost and latency of larger Claude models. Matching Claude Sonnet 4’s performance...",
    provider: "anthropic",
    gatewayModelId: "anthropic/claude-haiku-4.5",
    providers: ["anthropic", "azure", "google", "amazon-bedrock"],
    contextWindow: 200000,
    maxOutput: 64000,
    inputPrice: 1,
    outputPrice: 5,
    threshold: 0.8,
    minTier: "lite",
    capabilities: { tools: true, vision: true },
    enabled: true,
    sortOrder: 22,
  },
  {
    slug: "grok-4.1-fast-non-reasoning",
    name: "Grok 4.1 Fast Non Reasoning",
    provider: "xai",
    gatewayModelId: "xai/grok-4.1-fast-non-reasoning",
    providers: ["xai"],
    contextWindow: 2000000,
    maxOutput: 30000,
    inputPrice: 0.2,
    outputPrice: 0.5,
    threshold: 0.85,
    minTier: "lite",
    capabilities: { tools: true },
    enabled: true,
    sortOrder: 40,
  },
  {
    slug: "grok-4.1-fast-reasoning",
    name: "Grok 4.1 Fast",
    provider: "xai",
    gatewayModelId: "xai/grok-4.1-fast-reasoning",
    providers: ["xai"],
    contextWindow: 2000000,
    maxOutput: 30000,
    inputPrice: 0.2,
    outputPrice: 0.5,
    threshold: 0.85,
    minTier: "lite",
    capabilities: { tools: true, reasoning: true },
    reasoningEffort: "provider-default",
    enabled: true,
    sortOrder: 41,
  },
];
