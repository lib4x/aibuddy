/**
 * Agent types — AI agent configuration and management.
 */

/** Agent summary for list views and chat member display */
export interface Agent {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  avatar: string | null;
  /** Iconify icon name from config.emoji, e.g. "twemoji:technologist" */
  emoji: string | null;
  modelId: string | null;
  isBuiltin: boolean;
  isActive: boolean;
  createdAt: string;
}

/** Full agent detail including configuration */
export interface AgentDetail extends Agent {
  instructions: string | null;
  tools: string[] | null;
  config: AgentConfig | null;
  activePromptId: string | null;
  updatedAt: string;
}

/** Agent runtime configuration stored in config JSONB */
export interface AgentConfig {
  /** Icon identifier (iconify icon name, e.g. "twemoji:technologist") */
  emoji?: string;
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

/** Tool definition for UI display */
export interface AgentToolInfo {
  key: string;
  label: string;
  description?: string;
  group: string;
  icon: string;
}
