/**
 * Minimal `{{VAR}}` string-template interpolation — pure, zero-dep.
 * Shared by the agent's prompt/instructions builder and tools (e.g. view_skill)
 * that render workflow partials.
 */
export function renderTemplate(template: string, variables: Record<string, string>): string {
  let rendered = template;
  for (const [key, value] of Object.entries(variables)) {
    rendered = rendered.replaceAll(`{{${key}}}`, value);
  }
  return rendered;
}
