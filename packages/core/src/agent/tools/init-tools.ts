/**
 * Tool registry initialization.
 *
 * Registers all built-in tools at app startup. Business layer may register
 * additional tools (e.g. MCP) via `toolRegistry.register()` after initialization.
 */

import { TOOL_CONFIG_METAS, TOOL_NAME_TO_KEY } from "@aibuddy/common";
import { knowledgeServerConfig, knowledgeSubagentRegistration } from "@aibuddy/knowledge";
import { memoryServerConfig } from "@aibuddy/memory";
import { viewSkillServerConfig } from "@aibuddy/skill";
import { careerCoachServerConfig, matchingServerConfig, workbenchServerConfig } from "@aibuddy/workbench";

import { registerBuiltInSubagent } from "../subagents";
import { askUserQuestionServerConfig } from "./ask-user-question.tool";
import { completeServerConfig } from "./complete.tool";
import { confirmServerConfig } from "./confirm.tool";
import { draftScheduleServerConfig } from "./draft-schedule.tool";
import { exaCompanySearchServerConfig, exaPeopleSearchServerConfig } from "./exa-search.tool";
import { filesystemServerConfig } from "./filesystem.tool";
import { gateServerConfig } from "./gate.tool";
import { inheritContextServerConfig } from "./inherit-context.tool";
import { planServerConfig } from "./plan.tool";
import { reflectServerConfig } from "./reflect.tool";
import { reportSecurityViolationServerConfig } from "./report-security-violation.tool";
import { shellServerConfig } from "./shell.tool";
import { suggestActionsServerConfig } from "./suggest-actions.tool";
import { taskServerConfig } from "./task.tool";
import { tavilySearchServerConfig } from "./tavily-search.tool";
import { teamServerConfig } from "./team.tool";
import { toolRegistry } from "./tool-registry";
import { toolSearchServerConfig } from "./tool-search.tool";
import { viewToolCallServerConfig } from "./view-tool-call.tool";
import { waitAndResumeServerConfig } from "./wait-and-resume.tool";
import { writeTodosServerConfig } from "./write-todos.tool";

/**
 * Initialize the tool registry with all built-in tools.
 *
 * Call once at app startup, before any agent execution.
 * After this, business layer can register additional tools via `toolRegistry.register()`.
 */
export function initToolRegistry() {
  // Core tools — agent flow control
  toolRegistry.register(askUserQuestionServerConfig);
  toolRegistry.register(completeServerConfig);
  toolRegistry.register(reportSecurityViolationServerConfig);
  toolRegistry.register(confirmServerConfig);
  toolRegistry.register(gateServerConfig);
  toolRegistry.register(writeTodosServerConfig);
  toolRegistry.register(planServerConfig);

  // System tools — environment capabilities
  toolRegistry.register(filesystemServerConfig);
  toolRegistry.register(shellServerConfig);
  toolRegistry.register(tavilySearchServerConfig);
  toolRegistry.register(exaPeopleSearchServerConfig);
  toolRegistry.register(exaCompanySearchServerConfig);
  toolRegistry.register(toolSearchServerConfig);
  toolRegistry.register(knowledgeServerConfig);

  // Advanced tools — higher-level reasoning / execution
  toolRegistry.register(reflectServerConfig);
  toolRegistry.register(taskServerConfig);
  toolRegistry.register(viewSkillServerConfig);
  toolRegistry.register(viewToolCallServerConfig);
  toolRegistry.register(memoryServerConfig);
  toolRegistry.register(inheritContextServerConfig);
  toolRegistry.register(workbenchServerConfig);
  toolRegistry.register(matchingServerConfig);
  toolRegistry.register(careerCoachServerConfig);
  toolRegistry.register(suggestActionsServerConfig);
  toolRegistry.register(teamServerConfig);
  toolRegistry.register(waitAndResumeServerConfig);
  toolRegistry.register(draftScheduleServerConfig);

  // Built-in subagents — capability-owned (like tools), registered here at boot so core
  // names no specific capability. The engine resolves each per run via buildSubagentDefs.
  registerBuiltInSubagent(knowledgeSubagentRegistration);

  // Tool name → config key mappings (derived from shared TOOL_KEY_TO_NAMES
  // in @aibuddy/common — single source of truth for both backend registry and
  // the client-side tool-config assertion).
  toolRegistry.registerNameMappings(TOOL_NAME_TO_KEY);

  // Fail-fast: any drift between the backend registry and the UI-facing
  // TOOL_CONFIG_METAS (common) crashes startup so the gap can't silently ship.
  // `mcp` is registered separately by server/desktop infra, not by core.
  toolRegistry.assertConsistent(
    TOOL_CONFIG_METAS.map((m) => m.key),
    ["mcp"],
  );
}

/** Core tool keys — agent flow control */
export const CORE_TOOL_KEYS = [
  "ask_user_question",
  "confirm",
  "gate",
  "write_todos",
  "complete",
  "report_security_violation",
] as const;

/** All built-in tool keys (core + system + advanced, excluding experimental) */
export const ALL_TOOL_KEYS = [
  ...CORE_TOOL_KEYS,
  "planning",
  "filesystem",
  "execute",
  "tavily_search",
  "exa_people_search",
  "exa_company_search",
  "tool_search",
  "knowledge",
  // reflect intentionally NOT default-on — it's opt-in, not part of the base loadout.
  "view_skill",
  "view_tool_call",
  "memory",
  "inherit_context",
  "workbench",
  "matching",
  "wait_and_resume",
  "draft_schedule",
  "task",
] as const;

/**
 * Tool keys pending independent testing — not included in ALL_TOOL_KEYS yet.
 * `team` requires an explicit TeamContext (opt-in per conversation) and self-gates to
 * `{}` without one, so it stays out of the general-assistant base loadout.
 */
export const EXPERIMENTAL_TOOL_KEYS = ["team"] as const;
