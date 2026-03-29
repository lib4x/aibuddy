/**
 * MCP credential injection utility.
 *
 * Replaces {{key}} template placeholders in transport config
 * with actual credential values provided by the user.
 */

import type { McpTransportConfig } from "@zapvol/common";

/**
 * Inject credentials into a transport config by replacing {{key}} placeholders.
 *
 * @example
 * ```ts
 * const transport = {
 *   type: "sse",
 *   url: "https://mcp.linear.app/sse",
 *   headers: { "Authorization": "Bearer {{accessToken}}" }
 * }
 * const credentials = { accessToken: "lin_api_xxx" }
 * const result = injectCredentials(transport, credentials)
 * // result.headers.Authorization === "Bearer lin_api_xxx"
 * ```
 */
export function injectCredentials(
  transport: McpTransportConfig,
  credentials: Record<string, string>,
): McpTransportConfig {
  const result = { ...transport };

  if ("headers" in result && result.headers) {
    result.headers = replaceTemplateValues(result.headers, credentials);
  }

  if (result.type === "stdio" && result.env) {
    result.env = replaceTemplateValues(result.env, credentials);
  }

  return result;
}

function replaceTemplateValues(
  record: Record<string, string>,
  credentials: Record<string, string>,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(record)) {
    result[key] = value.replace(/\{\{(\w+)\}\}/g, (_, varName: string) => {
      return credentials[varName] ?? `{{${varName}}}`;
    });
  }
  return result;
}
