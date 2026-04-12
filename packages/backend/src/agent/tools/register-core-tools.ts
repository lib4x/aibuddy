/**
 * Register all tools.
 *
 * Call this at app startup to populate the tool registry.
 */

import { registerToolConfig, registerToolNameMappings } from ".";
import { askUserQuestionServerConfig } from "./ask-user-question.tool";
import { completeServerConfig } from "./complete.tool";
import { confirmServerConfig } from "./confirm.tool";
import { exaCompanySearchServerConfig, exaPeopleSearchServerConfig } from "./exa-search.tool";
import { filesystemServerConfig } from "./filesystem.tool";
import { loadSkillServerConfig } from "./load-skill.tool";
import { memoryServerConfig } from "./memory.tool";
import { reflectServerConfig } from "./reflect.tool";
import { shellServerConfig } from "./shell.tool";
import { taskServerConfig } from "./task.tool";
import { tavilySearchServerConfig } from "./tavily-search.tool";
import { writeTodosServerConfig } from "./write-todos.tool";

export function registerCoreTools() {
  // Core tools — agent flow control
  registerToolConfig(askUserQuestionServerConfig);
  registerToolConfig(completeServerConfig);
  registerToolConfig(confirmServerConfig);
  registerToolConfig(writeTodosServerConfig);

  // System tools — environment capabilities
  registerToolConfig(filesystemServerConfig);
  registerToolConfig(shellServerConfig);
  registerToolConfig(tavilySearchServerConfig);
  registerToolConfig(exaPeopleSearchServerConfig);
  registerToolConfig(exaCompanySearchServerConfig);

  // Advanced tools — higher-level reasoning / execution
  registerToolConfig(reflectServerConfig);
  registerToolConfig(taskServerConfig);
  registerToolConfig(loadSkillServerConfig);
  registerToolConfig(memoryServerConfig);

  // Tool name → config key mappings
  registerToolNameMappings({
    // Core
    ask_user_question: "ask_user_question",
    complete: "complete",
    confirm: "confirm",
    write_todos: "write_todos",
    // System — filesystem group: 6 tools → 1 config
    ls: "filesystem",
    read_file: "filesystem",
    write_file: "filesystem",
    edit_file: "filesystem",
    grep: "filesystem",
    glob: "filesystem",
    execute: "execute",
    tavily_search: "tavily_search",
    exa_people_search: "exa_people_search",
    exa_company_search: "exa_company_search",
    // Advanced
    reflect: "reflect",
    task: "task",
    load_skill: "load_skill",
    save_memory: "memory",
    recall_memory: "memory",
  });
}

/** Core tool keys — agent flow control */
export const CORE_TOOL_KEYS = ["ask_user_question", "complete", "confirm", "write_todos"] as const;

/** All tool keys including system tools */
export const ALL_TOOL_KEYS = [
  ...CORE_TOOL_KEYS,
  "filesystem",
  "execute",
  "tavily_search",
  "exa_people_search",
  "exa_company_search",
  "reflect",
  "load_skill",
  "memory",
] as const;

/**
 * Tool keys pending independent testing — not included in ALL_TOOL_KEYS yet.
 * Import individually when testing: task (subagent spawning).
 */
export const EXPERIMENTAL_TOOL_KEYS = ["task"] as const;
