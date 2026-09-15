/**
 * Agent types — AI agent configuration and management.
 */

/**
 * Canonical expert categories — the browse axis for the member picker's category
 * chips and the "AI colleagues" catalogue. `category` on an agent is stored as a
 * free string (DB-flexible); this is the KNOWN set the UI renders chips + labels
 * for. An unknown/absent value falls under "general". Labels live in i18n
 * (`common:agentCategory.*`), not here.
 */
export const AGENT_CATEGORIES = ["research", "data", "writing", "design", "ops", "engineering", "general"] as const;
export type AgentCategory = (typeof AGENT_CATEGORIES)[number];

/** Agent summary for list views and chat member display */
export interface Agent {
  id: string;
  slug: string;
  name: string;
  /** Persona nickname shown under the professional title in the catalogue
   *  (name「内容创作专家」+ persona「文爆爆」). Human-facing flavour; never reaches
   *  the model. Null = no nickname. */
  persona: string | null;
  description: string | null;
  avatar: string | null;
  /** Curated, user-facing value tags (≤3) — WHAT this expert delivers
   *  (职位搜索 / 简历定制 / 投递管理), not its tools. The catalogue card + detail
   *  render these instead of the internal tool/skill/MCP makeup. */
  highlights: string[];
  /** Expert category — the picker/catalogue browse axis. Null = uncategorized. */
  category: string | null;
  /** Tool config keys (or `["*"]` for all) — lets the catalogue show the capability
   *  makeup at a glance without loading full detail. */
  tools: string[] | null;
  /** Enabled skill count (derived from config.skills) — catalogue capability signal. */
  skillCount: number;
  /** Connected MCP server count (derived from config.mcpServerIds) — capability signal. */
  mcpCount: number;
  /** How many teams (channels) this expert is a member of — adoption / "it's useful" signal. */
  teamCount: number;
  modelId: string | null;
  /** Owner. `null` = system/platform expert (visible to everyone, admin-curated);
   *  a userId = a personal expert its owner created (visible only to them). Mirrors
   *  the system-vs-user split skills/knowledge already use. */
  ownerId: string | null;
  isBuiltin: boolean;
  isActive: boolean;
  createdAt: string;
}

/** Full agent detail including configuration */
export interface AgentDetail extends Agent {
  instructions: string | null;
  config: AgentConfig | null;
  activePromptId: string | null;
  updatedAt: string;
}

/** Agent runtime configuration stored in config JSONB */
export interface AgentConfig {
  /** Conversation starters shown when user opens the chat */
  conversationStarters?: string[];
  /** Maximum steps per execution */
  maxSteps?: number;
  /** Temperature for generation (0-2) */
  temperature?: number;
  /** Top-P / nucleus sampling (0-1) */
  topP?: number;
  /** Enabled MCP server IDs */
  mcpServerIds?: string[];
  /** Enabled skill names */
  skills?: string[];
  /** Custom metadata */
  [key: string]: unknown;
}
