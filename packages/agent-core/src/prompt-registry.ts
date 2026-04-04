import type { LanguageModel, SystemModelMessage } from "ai";

import type { ModelTier } from "@zapvol/common";

import type { ZapvolContext } from "./context";
import { createCachedInstructions } from "./model";
import { interpolatePrompt } from "./prompts/interpolate";
import { MAIN_PROMPT } from "./prompts/main-prompt";
import { MEMORY_PARTIAL, TOOL_INSTRUCTIONS_PARTIAL } from "./prompts/partials";
import { buildToolInstructionsText } from "./tools";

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

  // Phase C: sandbox summary injection
  if (context.sandbox) {
    const { summary, workspace } = context.sandbox;
    if (summary?.runtime) lines.push(`- **Runtime:** ${summary.runtime}`);
    if (workspace) lines.push(`- **Workspace Root:** ${workspace} (always use absolute paths, never relative)`);
    if (summary?.platform) lines.push(`- **Platform:** ${summary.platform}`);
  } else if (context.workspace) {
    lines.push(`- **Workspace Root:** ${context.workspace}`);
  }

  return lines.join("\n");
}

export interface PromptResolveParams {
  context: ZapvolContext;
  tier: ModelTier;
  /** Tool config keys to build instructions for */
  toolKeys: readonly string[];
  /** User memory content (from Memory service) */
  memory?: string;
  /** Per-agent custom instructions (injected between core prompt and memory) */
  agentInstructions?: string;
}

/**
 * Prompt Registry — dynamically assembles agent instructions.
 *
 * Assembly order (mirrors myna's promptRegistry):
 *   [1] System Core       — main-prompt (role, principles, workflow — static)
 *   [2] Memory            — user memory/preferences (optional, dynamic)
 *   [3] Tool Instructions — per-tool prompt descriptions (dynamic, Phase B)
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

    // [1] System Core
    sections.push(MAIN_PROMPT);

    // [1.5] Agent Instructions (optional — per-agent custom instructions from DB)
    if (params.agentInstructions?.trim()) {
      sections.push(`## Agent Instructions\n\n${params.agentInstructions.trim()}`);
    }

    // [2] Memory (optional)
    if (memory?.trim()) {
      sections.push(
        interpolatePrompt(MEMORY_PARTIAL, {
          ...variables,
          MEMORY_CONTENT: memory.trim(),
        }),
      );
    }

    // [3] Tool Instructions
    if (params.toolKeys.length > 0) {
      const toolInstructionsText = await buildToolInstructionsText(params.toolKeys, context);
      if (toolInstructionsText.trim()) {
        sections.push(
          interpolatePrompt(TOOL_INSTRUCTIONS_PARTIAL, {
            ...variables,
            TOOL_LIST: toolInstructionsText,
          }),
        );
      }
    }

    // [4] Environment
    sections.push(buildEnvironmentSection(context));

    const composed = sections.join("\n\n---\n\n");
    const processed = interpolatePrompt(composed, variables);

    return createCachedInstructions(processed, model);
  },
};
