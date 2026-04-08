/**
 * Interpolate template variables in a prompt string.
 *
 * Replaces {{KEY}} placeholders with corresponding values.
 *
 * @param template - Template string with {{VARIABLE}} placeholders
 * @param variables - Key-value pairs to substitute
 * @returns Processed string with all placeholders replaced
 */
export function interpolatePrompt(template: string, variables: Record<string, string>): string {
  let processed = template;

  for (const [key, value] of Object.entries(variables)) {
    const placeholder = `{{${key}}}`;
    processed = processed.replaceAll(placeholder, value);
  }

  return processed;
}
