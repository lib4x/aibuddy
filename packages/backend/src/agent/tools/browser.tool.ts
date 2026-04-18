/**
 * Browser Use tool — drives the user's logged-in Chrome via the Zapvol Browser Extension.
 *
 * Single tool with an action discriminated union (navigate / click / type / screenshot /
 * extract / …) aligned with Browser Use's action schema. Every call is enforced
 * extension-side against the user's per-domain allowlist and active session TTL.
 *
 * Gated on `context.browserBridge` — if absent (tier disabled or user has no extension
 * paired) the tool is omitted and the prompt contributes nothing.
 */

import { tool, zodSchema } from "ai";
import { z } from "zod";

import type { BrowserAction, ServerToolConfig } from "@zapvol/common";
import { browserActionSchema, TOOL_NAME_BROWSER } from "@zapvol/common";

import type { ZapvolContext } from "../context";

// Anthropic/Bedrock/Vertex all require the tool input_schema to be a top-level
// JSON-Schema object (i.e. `type: "object"`). `browserActionSchema` is a
// discriminated union, which serialises as `{"anyOf":[…]}` with no top-level
// `type`. Wrap it in a thin envelope so the shape that hits the model is:
//   { "type": "object", "properties": { "action": { "anyOf": [...] } } }
const browserToolInputSchema = z.object({
  action: browserActionSchema.describe(
    "One action to run — pick one of navigate / click / type / press_key / scroll / screenshot / extract / wait_for / get_tabs / open_tab / close_tab.",
  ),
});

export const BROWSER_TOOL_PROMPT = `## Browser Use Tool

The \`browser\` tool drives a real Chrome tab inside the user's logged-in browser via the Zapvol Browser Extension.
Use it only when you need to reach content whose auth session you do not have — e.g. Gmail, company intranet, a
banking dashboard, a tenant-specific SaaS page. For public web content, prefer \`tavily_search\` or \`exa_*\`.

### Authorization boundary

Every call goes through an explicit user-granted session scoped to a single domain with a time-to-live (default
15 min). If the user has not approved the target domain, the extension returns \`error.code = "scope_violation"\`
— treat as terminal, tell the user what you wanted to do, and ask them to approve the domain in the extension popup.

### Actions (one per call)

The tool takes a single \`action\` object whose \`type\` field picks the operation:

- \`{ action: { type: "navigate", url } }\` — load URL in the session tab (URL's domain must match the active session)
- \`{ action: { type: "click", selector } }\` — real click via CDP \`Input.dispatchMouseEvent\` (event.isTrusted = true)
- \`{ action: { type: "type", selector, text } }\` — type into the focused element via CDP
- \`{ action: { type: "press_key", key } }\` — named key: Enter / Tab / Escape / ArrowDown / …
- \`{ action: { type: "scroll", direction, amount? } }\` — scroll up/down (default: one viewport)
- \`{ action: { type: "screenshot", fullPage? } }\` — capture PNG as base64 data URL
- \`{ action: { type: "extract", selector? } }\` — read DOM text + outerHTML; omit selector for full page
- \`{ action: { type: "wait_for", selector, timeoutMs? } }\` — poll until element is visible
- \`{ action: { type: "get_tabs" } }\` — list tabs in the allowlist (metadata only)
- \`{ action: { type: "open_tab", url, focus? } }\` / \`{ action: { type: "close_tab", tabId } }\` — tab lifecycle.
  By default \`open_tab\` lands in a dedicated minimized BUA window so the user's main browser isn't disturbed — prefer
  this. Pass \`focus: true\` only when the user explicitly asked to see the result (e.g. "show me this page"). Even when
  the user already has the same domain open in their own tab, \`open_tab\` creates an independent session in the BUA
  window — the two sessions coexist and don't interfere, so you never need to check "is the user on this site already".

### Rules

- One action per call. Plan multi-step flows by calling the tool repeatedly.
- **Track your own tabId.** \`open_tab\` returns \`{ tabId, ... }\`; use that \`tabId\` on every subsequent action so you
  don't accidentally route through the user's own tab (the same domain can host multiple sessions). If you omit \`tabId\`,
  the extension prefers a BUA-owned tab (agent-created) and falls back to a single user-owned tab; when multiple
  candidates exist without an explicit \`tabId\`, the call fails with \`session_not_found\` listing the candidates.
- Before clicking something, \`extract\` or \`screenshot\` to confirm the selector resolves.
- On \`element_not_found\`, re-\`extract\` the page and derive a new selector — do not retry the same selector.
- On \`session_expired\`, ask the user to re-approve in the extension popup; do not attempt more actions.
- On \`scope_violation\`, stop and report which domain was blocked; the user will decide whether to allow it.
- On \`internal_error\` containing "extension not connected", stop and ask the user to pair / reconnect the extension.
- \`screenshot\` output is large; only call when you genuinely need vision. Prefer \`extract\` for text content.
- **Concurrency**: only one \`browser\` action should be in flight against a given (domain, tab) session at any time.
  Within a single agent run this is automatic (the agent loop awaits each tool before the next). If the same user has
  multiple concurrent agent runs targeting the same session, interleaving of real input events is undefined — prefer
  distinct tabs or domains across concurrent runs.`;

export const browserServerConfig: ServerToolConfig = {
  name: TOOL_NAME_BROWSER,

  prompt: async (context: ZapvolContext) => {
    if (!context.browserBridge) return "";
    return BROWSER_TOOL_PROMPT;
  },

  createTools: async (context: ZapvolContext) => {
    if (!context.browserBridge) return {};

    const bridge = context.browserBridge;
    const taskId = context.taskId;

    const browser = tool({
      description: [
        "Drive the user's logged-in Chrome tab via the Zapvol Browser Extension.",
        "Single tool with an action discriminated union — pick one action per call from: navigate, click, type,",
        "press_key, scroll, screenshot, extract, wait_for, get_tabs, open_tab, close_tab.",
        "Every action requires a user-approved per-domain session on the target; the extension rejects out-of-scope",
        "calls with scope_violation. Prefer extract over screenshot when you only need text.",
      ].join(" "),
      inputSchema: zodSchema(browserToolInputSchema),
      execute: async (input) => {
        const action = (input as { action: BrowserAction }).action;
        const result = await bridge.request(action);
        // Live progress for the extension's floating ball / sidepanel — one milestone
        // per action with the outcome. Errors include the extension error message so
        // "click · scope_violation" is self-explanatory.
        bridge.push({
          type: "task_milestone",
          taskId,
          actionType: action.type,
          domain: extractDomain(action),
          ok: result.ok,
          message: result.ok ? undefined : `${result.error.code}: ${result.error.message}`,
        });
        if (result.ok) {
          return { ok: true, action: action.type, result: result.result };
        }
        return { ok: false, action: action.type, error: result.error };
      },
    });

    return { [TOOL_NAME_BROWSER]: browser };
  },

  compact: (_toolName, input, output) => {
    const action = (input as { action?: BrowserAction } | undefined)?.action?.type;
    const o = output as Record<string, unknown>;
    if (!o.ok) return { output: { ok: false, action, error: o.error } };

    const result = o.result as Record<string, unknown> | undefined;
    if (action === "screenshot" && result && typeof result.dataUrl === "string") {
      return { output: { ok: true, action, captured: true, byteEstimate: result.dataUrl.length } };
    }
    if (action === "extract" && result && typeof result.text === "string") {
      const text = result.text;
      const truncated = text.length > 2000 ? `${text.slice(0, 2000)}\n…[truncated ${text.length - 2000} chars]` : text;
      return { output: { ok: true, action, text: truncated, textLength: text.length } };
    }
    return undefined;
  },

  toClientOutput: (output) => {
    const o = output as Record<string, unknown>;
    if (!o.ok) return o;
    const action = o.action;
    const result = o.result as Record<string, unknown> | undefined;
    if (action === "screenshot" && result && typeof result.dataUrl === "string") {
      return { ok: true, action, dataUrl: result.dataUrl };
    }
    if (action === "extract" && result) {
      return {
        ok: true,
        action,
        text: result.text ?? "",
        textLength: typeof result.text === "string" ? result.text.length : 0,
      };
    }
    return o;
  },
};

/** Best-effort domain extraction for milestone events — only `navigate` / `open_tab` carry a URL. */
function extractDomain(action: BrowserAction): string | undefined {
  if (action.type !== "navigate" && action.type !== "open_tab") return undefined;
  try {
    return new URL(action.url).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}
