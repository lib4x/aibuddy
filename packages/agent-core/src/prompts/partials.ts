/**
 * Prompt partials — template strings for dynamic sections.
 *
 * Each partial uses {{VARIABLE}} placeholders that get replaced
 * by interpolatePrompt() during assembly.
 */

/** Memory section — injected when user has stored memory/preferences */
export const MEMORY_PARTIAL = `## User Memory

The following information reflects what is known about this user from past interactions. Use it to personalize your
responses and avoid asking for information already provided.

{{MEMORY_CONTENT}}`;

/** Tool instructions section — injected with dynamically-built tool descriptions */
export const TOOL_INSTRUCTIONS_PARTIAL = `## Available Tools

In order to complete the objective that the user asks of you, you have access to a number of standard tools.

{{TOOL_LIST}}`;
