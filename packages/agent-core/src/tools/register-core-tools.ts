/**
 * Register all tools.
 *
 * Call this at app startup to populate the tool registry.
 */

import { registerToolConfig, registerToolNameMappings } from ".";
import { askUserQuestionServerConfig } from "./ask-user-question.tool";
import { completeServerConfig } from "./complete.tool";
import { confirmServerConfig } from "./confirm.tool";
import { filesystemServerConfig } from "./filesystem.tool";
import { readSkillServerConfig } from "./read-skill.tool";
import { reflectServerConfig } from "./reflect.tool";
import { runCodeServerConfig } from "./run-code.tool";
import { shellServerConfig } from "./shell.tool";
import { taskServerConfig } from "./task.tool";
import { tavilySearchServerConfig } from "./tavily-search.tool";
import { writeTodosServerConfig } from "./write-todos.tool";

export function registerCoreTools() {
  // Core tools (no sandbox required)
  registerToolConfig(askUserQuestionServerConfig);
  registerToolConfig(reflectServerConfig);
  registerToolConfig(completeServerConfig);
  registerToolConfig(confirmServerConfig);
  registerToolConfig(writeTodosServerConfig);

  // Sandbox tools (require sandbox capabilities)
  registerToolConfig(filesystemServerConfig);
  registerToolConfig(shellServerConfig);
  registerToolConfig(runCodeServerConfig);

  // Advanced tools
  registerToolConfig(readSkillServerConfig);
  registerToolConfig(taskServerConfig);
  registerToolConfig(tavilySearchServerConfig);

  // Tool name → config key mappings
  registerToolNameMappings({
    ask_user_question: "ask_user_question",
    reflect: "reflect",
    complete: "complete",
    confirm: "confirm",
    write_todos: "write_todos",
    execute: "execute",
    run_code: "run_code",
    // Filesystem group: 6 tools → 1 config
    ls: "filesystem",
    read_file: "filesystem",
    write_file: "filesystem",
    edit_file: "filesystem",
    grep: "filesystem",
    glob: "filesystem",
    // Advanced tools
    read_skill: "read_skill",
    task: "task",
    tavily_search: "tavily_search",
  });
}

/** Core tool keys (no sandbox required) */
export const CORE_TOOL_KEYS = ["ask_user_question", "reflect", "complete", "confirm", "write_todos"] as const;

/** All tool keys including sandbox tools */
export const ALL_TOOL_KEYS = [...CORE_TOOL_KEYS, "filesystem", "execute", "read_skill", "tavily_search"] as const;

/**
 * Tool keys pending independent testing — not included in ALL_TOOL_KEYS yet.
 * Import individually when testing: run_code (requires Jupyter), task (subagent spawning).
 */
export const EXPERIMENTAL_TOOL_KEYS = ["run_code", "task"] as const;
