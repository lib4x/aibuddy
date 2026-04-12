/**
 * Prompt partials — template strings for dynamic sections.
 *
 * Each partial uses {{VARIABLE}} placeholders that get replaced
 * by interpolatePrompt() during assembly.
 */

/** Tool instructions section — injected with dynamically-built tool descriptions */
export const TOOL_INSTRUCTIONS_PARTIAL = `## Available Tools

In order to complete the objective that the user asks of you, you have access to a number of standard tools.

{{TOOL_LIST}}`;
