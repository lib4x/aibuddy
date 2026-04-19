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

/**
 * Tool-level reference for the `browser` tool. Role-neutral: describes actions, selectors, and
 * error codes as mechanical facts. Role-specific orchestration (delivery format, user channel,
 * escalation semantics) lives with the consuming agent's instructions — currently only the
 * browser subagent sees this prompt because INTERNAL_ONLY_TOOLS strips `browser` from the main
 * agent's toolkit.
 */
export const BROWSER_TOOL_PROMPT = `## Browser Tool

The \`browser\` tool drives a real Chrome tab via the Zapvol Browser Extension. One action per call.
Every action runs against a user-approved per-domain session (default TTL 15 min); actions that
need one fail with \`scope_violation\` / \`session_expired\` / \`session_not_found\` when the
session is not valid.

### Actions

- \`open_tab(url, focus?)\` — opens a tab on an allowlisted domain and **auto-creates a session**.
  Returns \`{ tabId, windowId, domain, expiresAt }\`. By default lands in a hidden BUA window (does
  not steal user focus); \`focus: true\` opens in the user's focused window — use sparingly.
  **Pass the returned \`tabId\` on every subsequent action.**
- \`navigate(url, tabId?)\` — load URL in the session tab; the URL's domain must match the session.
- \`click(selector, tabId?)\`, \`type(selector, text, tabId?)\`, \`press_key(key, tabId?)\`,
  \`scroll(direction, amount?, tabId?)\` — interact via CDP (events have \`isTrusted = true\`).
- \`extract(selector?, tabId?)\` — read DOM as \`{ text, html }\`; full page when selector omitted.
- \`wait_for(selector, timeoutMs?, tabId?)\` — poll until visible (default 10s, max 60s).
- \`screenshot(fullPage?, tabId?)\` — PNG base64. Large payload; prefer \`extract\` for text.
- \`get_tabs()\` — list allowlist-matching tabs (metadata only, no session required).
- \`close_tab(tabId)\` — close the tab (ends its session).

### Authoring selectors

You have no persistent DOM handles — only the string returned by your last \`extract\`. Always
\`extract\` before \`click\` / \`type\` so your selector is grounded in what you just observed; never
guess. Prefer stable attributes: \`[data-id]\`, \`[aria-label]\`, \`[data-testid]\`, \`:nth-child(n)\`.
Avoid generated class chains like \`.sc-abc123.xyz\` — they break on site redeploys.

After \`click\`, DOM state may change asynchronously. Pair state-dependent actions with \`wait_for\`.

### Error codes

- \`scope_violation\` — domain not allowlisted. **Terminal** for this plan.
- \`session_expired\` — session TTL lapsed. **Terminal**.
- \`session_not_found\` — no session on the resolved tab, or ambiguous across multiple candidates
  (pass \`tabId\` explicitly to disambiguate — the extension refuses to guess).
- \`tab_not_found\` — the tab was closed.
- \`element_not_found\` — selector matched nothing. Re-\`extract\` and derive a new selector; do
  not retry the same one.
- \`timeout\` on \`wait_for\` — page slow or selector wrong. \`extract\` to see current state; retry
  once with larger \`timeoutMs\` if the page is still loading; otherwise adjust the approach.
- \`debugger_attach_failed\` — DevTools open on the tab. **Terminal**.
- \`internal_error\` — platform failure. **Terminal** (treat as such).

"Terminal" means: stop pursuing this plan. How to escalate depends on your role as a caller — see
your role-specific instructions for the correct delivery format.`;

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
      execute: async (input, { abortSignal }) => {
        const action = (input as { action: BrowserAction }).action;
        // Forward the AI SDK's per-call abort signal so Stop now / parent-agent cancel
        // cleanly cancels an in-flight BUA action instead of waiting out the pool timeout.
        const result = await bridge.request(action, abortSignal);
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
