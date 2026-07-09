/**
 * Prompt partials — template strings for dynamic sections, plus `renderTemplate`
 * that fills them.
 *
 * Each partial uses {{VARIABLE}} placeholders that get replaced by renderTemplate()
 * during assembly.
 */

/** Render a template string: replace every `{{KEY}}` placeholder with its value (plain
 *  substitution — no loops / conditionals). Domain-neutral; works on any {{}} template. */
export function renderTemplate(template: string, variables: Record<string, string>): string {
  let rendered = template;
  for (const [key, value] of Object.entries(variables)) {
    rendered = rendered.replaceAll(`{{${key}}}`, value);
  }
  return rendered;
}

/** Tool instructions section — injected with dynamically-built tool descriptions */
export const TOOL_INSTRUCTIONS_PARTIAL = `## Available Tools

In order to complete the objective that the user asks of you, you have access to a number of standard tools.

{{TOOL_LIST}}`;
