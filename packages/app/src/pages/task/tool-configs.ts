import type { ToolDisplayMode } from "@zapvol/common";

/**
 * Maps tool names to their display mode.
 *
 * - inline: rendered inside the message flow
 * - panel: opens in the side panel (workspace)
 * - modal: opens in a centered modal
 * - hitl: human-in-the-loop — requires user approval
 */
const TOOL_DISPLAY_MODES: Record<string, ToolDisplayMode> = {
  // Inline tools (shown in message flow)
  reflect: "inline",
  write_todos: "inline",
  tavily_search: "inline",
  ls: "inline",
  glob: "inline",
  grep: "inline",
  read_skill: "inline",
  task: "inline",

  // Panel tools (side workspace)
  read_file: "panel",
  write_file: "panel",
  edit_file: "panel",
  run_code: "panel",
  execute: "panel",

  // Modal tools
  complete: "modal",

  // HITL tools (require user approval)
  ask_user_question: "hitl",
  confirm: "hitl",
};

/**
 * Returns the display mode for a given tool name.
 * Falls back to "inline" for unknown tools.
 */
export function getToolDisplayMode(toolName: string): ToolDisplayMode {
  return TOOL_DISPLAY_MODES[toolName] ?? "inline";
}
