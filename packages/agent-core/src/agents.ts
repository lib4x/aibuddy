/**
 * Agent type registry — built-in agent configurations.
 *
 * Ported from myna's agent.ts. Provides static agent type configs
 * used by the task tool to spawn subagents.
 */

export interface AgentTypeConfig {
  agentType: string;
  description: string;
  tools: string | string[];
  instructions: string;
  modelName?: string;
}

const BUILTIN_GENERAL: AgentTypeConfig = {
  agentType: "general",
  description:
    "General agent for researching complex questions, searching for code, and executing multi-step tasks. When you are searching for a keyword or file and are not confident that you will find the right match in the first few tries use this agent to perform the search for you. This agent has access to all tools as the main agent.",
  tools: "*",
  instructions: "",
};

const BUILTIN_CODING: AgentTypeConfig = {
  agentType: "coding",
  description:
    "Coding agent specialized for code generation, editing, refactoring, and programming tasks. Use this agent when you need to write, modify, or analyze code. This agent is optimized for code-related work and has access to all tools.",
  tools: "*",
  instructions: "",
  modelName: "anthropic/claude-sonnet-4.6",
};

export function getActiveAgentConfigs(): AgentTypeConfig[] {
  return [BUILTIN_GENERAL, BUILTIN_CODING];
}

export function getAgentConfigByType(type: string): AgentTypeConfig | undefined {
  return getActiveAgentConfigs().find((a) => a.agentType === type);
}
