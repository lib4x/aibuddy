import type { LanguageModel, SystemModelMessage } from "ai";

import type { ZapvolContext } from "./context";
import { MEMORY_PARTIAL } from "./memory";
import { createCachedInstructions } from "./model";
import { interpolatePrompt } from "./prompts/interpolate";
import { MAIN_INSTRUCTIONS } from "./prompts/main-instructions";
import { TOOL_INSTRUCTIONS_PARTIAL } from "./prompts/partials";
import { TASK_INSTRUCTIONS } from "./prompts/task-instructions";
import { TEAM_MEMBER_INSTRUCTIONS } from "./prompts/team-member-instructions";
import { toolRegistry } from "./tools";

/** Core instructions chosen by agent kind. Cached at module load. */
const CORE_INSTRUCTIONS_BY_KIND = {
  main: MAIN_INSTRUCTIONS,
  subagent: TASK_INSTRUCTIONS,
  "team-member": TEAM_MEMBER_INSTRUCTIONS,
} as const;

/**
 * Build the dynamic environment section from context.
 *
 * Mirrors myna's buildEnvironmentSection():
 * - Current date + timezone
 * - Runtime info (sandbox summary, workspace, platform)
 */
function buildEnvironmentSection(context: ZapvolContext): string {
  const now = context.time ?? new Date();
  const date = now.toISOString().split("T")[0];
  const timezone = context.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;

  const lines = ["## Execution Environment", "", `- **Current Date:** ${date}`, `- **Timezone:** ${timezone}`];

  // Sandbox summary injection
  const { summary, workspace } = context.sandbox;
  if (summary?.runtime) lines.push(`- **Runtime:** ${summary.runtime}`);
  if (workspace) lines.push(`- **Workspace Root:** ${workspace} (always use absolute paths, never relative)`);
  if (summary?.platform) lines.push(`- **Platform:** ${summary.platform}`);

  return lines.join("\n");
}

export interface PromptResolveParams {
  context: ZapvolContext;
  /** Tool config keys to build instructions for */
  toolKeys: readonly string[];
  /** User memory content (from Memory service) */
  memory?: string;
  /** Per-agent custom instructions (injected between core prompt and memory) */
  agentInstructions?: string;
  /**
   * Selects which system core instructions to use.
   * - "main" (default): MAIN_INSTRUCTIONS — full Zapvol prompt with HITL workflow.
   * - "subagent": TASK_INSTRUCTIONS — for task-tool subagents (no clarify/confirm,
   *   delivery via `complete` only).
   */
  kind?: "main" | "subagent" | "team-member";
}

/**
 * Prompt Registry — dynamically assembles agent instructions.
 *
 * Assembly order:
 *   [1] System Core       — main-instructions (role, principles, workflow — static)
 *   [2] Tool Instructions — per-tool prompt descriptions (dynamic, cacheable)
 *   [3] Memory            — user memory/preferences (optional, dynamic)
 *   [4] Environment       — runtime context (time, workspace, OS — dynamic)
 *
 * Returns string or SystemModelMessage (with Anthropic cache control).
 */
export const promptRegistry = {
  async resolve(
    params: PromptResolveParams,
    model: LanguageModel,
  ): Promise<string | SystemModelMessage | SystemModelMessage[]> {
    const { context, memory } = params;
    const sections: string[] = [];

    const variables: Record<string, string> = {
      WORKSPACE: context.workspace || "/workspace",
      CURRENT_DATE: new Date().toISOString().split("T")[0],
    };

    // [1] System Core — select instructions by kind
    sections.push(CORE_INSTRUCTIONS_BY_KIND[params.kind ?? "main"]);

    // [1.5] Agent Instructions (optional — per-agent custom instructions from DB)
    if (params.agentInstructions?.trim()) {
      sections.push(`## Agent Instructions\n\n${params.agentInstructions.trim()}`);
    }

    // [2] Tool Instructions
    if (params.toolKeys.length > 0) {
      const toolInstructionsText = await toolRegistry.buildInstructionsText(params.toolKeys, context);
      if (toolInstructionsText.trim()) {
        sections.push(
          interpolatePrompt(TOOL_INSTRUCTIONS_PARTIAL, {
            ...variables,
            TOOL_LIST: toolInstructionsText,
          }),
        );
      }
    }

    // [3] Memory (optional)
    if (memory?.trim()) {
      sections.push(
        interpolatePrompt(MEMORY_PARTIAL, {
          ...variables,
          MEMORY_CONTENT: memory.trim(),
        }),
      );
    }

    // [4] Environment
    sections.push(buildEnvironmentSection(context));

    const composed = sections.join("\n\n---\n\n");
    const processed = interpolatePrompt(composed, variables);

    return createCachedInstructions(processed, model);
  },
};
