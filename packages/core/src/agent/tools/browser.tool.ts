/**
 * Browser Use tool — drives the user's logged-in Chrome via the Aibuddy Browser Extension.
 *
 * Single tool with an action discriminated union (navigate / click / type / screenshot /
 * extract / …) aligned with Browser Use's action schema. Every call is enforced
 * extension-side against the user's per-domain allowlist and active session TTL.
 *
 * Gated on the injected `deps.browserBridge` — if absent (tier disabled or user has no extension
 * paired) the tool is omitted and the prompt contributes nothing.
 */

import { zodSchema, type ToolSet } from "ai";
import { z } from "zod";

import type { BrowserAction, BrowserExtractResult } from "@aibuddy/common";
import { browserActionSchema, TOOL_NAME_BROWSER } from "@aibuddy/common";

import { defineTool } from "./define-tool";
import { compacted, skipCompaction } from "./tool-compact-helpers";
import type { ServerToolConfig, ToolBuildDeps } from "./types";

// Anthropic/Bedrock/Vertex all require the tool input_schema to be a top-level
// JSON-Schema object (i.e. `type: "object"`). `browserActionSchema` is a
// discriminated union, which serializes as `{"anyOf":[…]}` with no top-level
// `type`. Wrap it in a thin envelope so the shape that hits the model is:
//   { "type": "object", "properties": { "action": { "anyOf": [...] } } }
const browserToolInputSchema = z.object({
  action: browserActionSchema.describe(
    "One action to run — pick one of navigate / click / type / hover / evaluate / press_key / scroll / screenshot / extract / collect / wait_for / get_tabs / open_tab / close_tab.",
  ),
});

/**
 * Tool-level reference for the `browser` tool. Role-neutral: describes actions, selectors, and
 * error codes as mechanical facts. Role-specific orchestration (delivery format, user channel,
 * escalation semantics) lives with the consuming agent's instructions — currently only the
 * browser subagent sees this prompt because INTERNAL_ONLY_TOOLS strips `browser` from the main
 * agent's toolkit.
 */
export const BROWSER_TOOL_INSTRUCTIONS = `## Browser Tool

The \`browser\` tool drives a real Chrome tab via the Aibuddy Browser Extension. One action per call.
Sessions are **auto-created on first action** per tab — no approval step, no TTL. Actions fail with
\`domain_blocked\` (terminal) when the target domain is on the user's explicit deny-list, or
\`session_not_found\` when the referenced tab has no session and can't be inferred.

### Actions

- \`open_tab(url, focus?)\` — opens a tab and auto-creates a session on it. Returns
  \`{ tabId, windowId, domain }\`. By default lands in a hidden BUA window (does not steal user
  focus); \`focus: true\` opens in the user's focused window — use sparingly.
  **Pass the returned \`tabId\` on every subsequent action.**
- \`navigate(url, tabId?)\` — load URL in the target tab. Domain changes mid-session are fine;
  the session's domain silently updates.
- \`click({selector|uid}, tabId?)\`, \`type({selector|uid}, text, tabId?)\`,
  \`hover({selector|uid}, tabId?)\`, \`wait_for({selector|uid}, timeoutMs?, tabId?)\` — interact via
  CDP. **Prefer \`uid\`** from the last \`extract\`'s \`elements\` list; fall back to \`selector\`
  only when no suitable uid exists. \`hover\` exposes dropdowns/tooltips that only appear on mouse
  enter — useful before clicking a submenu.
- \`press_key(key, tabId?)\`, \`scroll(direction, amount?, tabId?)\` — page-level input.
- \`evaluate(expression, tabId?)\` — run a JS expression in the page and return the result.
  Wrapped in an arrow-IIFE — **use \`return\` to emit a value**. Ideal for bulk queries that
  would be tedious via click/extract: \`return document.querySelectorAll('.item').length\`,
  \`return Array.from(document.querySelectorAll('a')).map(a => a.href)\`, \`return document.title\`.
  Returns \`{ type, value }\` for serialisable results, \`{ type, description }\` otherwise, or
  \`{ type, truncated: true, preview }\` when >8KB. JS errors surface as \`invalid_action\`.
- \`extract(selector?, tabId?)\` — returns \`{ text, markdown, elements, obstacle? }\`:
  - \`markdown\`: the page as Markdown (nav/footer/aside/fixed overlays stripped). This is what you
    read to understand the page. Much cheaper than raw HTML and better-structured than plain text.
  - \`elements\`: interactive nodes from the accessibility tree as \`{ uid, role, name?, value? }\`.
    Use \`uid\` (e.g. \`"e7"\`) in the very next \`click\` / \`type\` / \`hover\` / \`wait_for\`.
    uids invalidate on navigation — re-\`extract\` after the page changes.
  - \`text\`: raw innerText (truncated). Use when you need to quote page content verbatim.
  - \`obstacle\`: present when the page looks like a login wall, CAPTCHA, or access-denied page.
    \`{ type: "auth_wall"|"captcha"|"access_denied", confidence: "low"|"high", message }\`.
    **\`confidence: "high"\` is a terminal signal — stop this plan and surface to the caller.**
    \`confidence: "low"\` is advisory; you may try one alternative (e.g. a different selector)
    before giving up.
- \`collect({ itemSelector, fields, nextSelector?, maxPages?, maxItems? }, tabId?)\` — structured, paginated
  list extraction. For every element matching \`itemSelector\`, projects \`fields\` into a row; each field is
  \`{ name, selector?, attr? }\` (\`selector\` is relative to the item; omit it to read the item itself; \`attr\`
  reads an attribute like \`"href"\` instead of text). If \`nextSelector\` is given, it clicks through pages until
  that control disappears, \`maxPages\` (default 5, max 20), or \`maxItems\` (default 200, max 500). Returns
  \`{ pages, items, truncated, stoppedReason, obstacle?, fieldMissRate? }\`.
  - **Use \`collect\` instead of paging a list with repeated \`extract\`+\`click\`** — it's one call and returns
    compact rows, not page-sized markdown. Author \`itemSelector\` / field selectors from a prior \`extract\` of a
    representative row.
  - \`stoppedReason\`: \`no_next\` / \`no_items\` = reached the end; \`max_pages\` / \`max_items\` = capped
    (\`truncated: true\`, more may exist — collect again from the next page if you need the rest); \`obstacle\` =
    a login wall / CAPTCHA appeared mid-collection (e.g. the session expired) — **terminal**, surface it.
  - \`fieldMissRate\` near 1 means your field selectors matched little — re-\`extract\` a row and fix them.
- \`screenshot(fullPage?, tabId?)\` — JPEG base64 (q=80, lossy). Large payload; prefer \`extract\` for text.
- \`get_tabs()\` — list allowlist-matching tabs (metadata only, no session required).
- \`close_tab(tabId)\` — close the tab (ends its session).

### Choosing a target: uid vs selector

Default loop: \`extract\` → inspect \`elements\` → \`click {uid: "e3"}\` / \`type {uid: "e5", text: "…"}\`.
uids are short, stable within the current DOM, and survive class-name churn. Use \`selector\` only
when the element you want isn't in \`elements\` (e.g. a non-interactive anchor whose role wasn't
surfaced). Prefer stable selectors: \`[data-id]\`, \`[aria-label]\`, \`[data-testid]\`. Avoid generated
class chains like \`.sc-abc123.xyz\` — they break on site redeploys.

After \`click\`, DOM state may change asynchronously. Pair state-dependent actions with \`wait_for\`.
If the page navigated, previous uids go stale — re-\`extract\` before the next interaction.

### Error codes

- \`domain_blocked\` — target domain is on the user's blocklist. **Terminal** for this plan — do
  not retry on a different tab or route through a different action.
- \`session_not_found\` — no session on the resolved tab, or ambiguous across multiple candidates
  (pass \`tabId\` explicitly to disambiguate — the extension refuses to guess).
- \`tab_not_found\` — the tab was closed.
- \`element_not_found\` — selector / uid matched nothing live on the page. Re-\`extract\` and pick
  a different target; do not retry the same one.
- \`element_stale\` — the uid is not in the extension's current cache (page navigated or extract
  was never called on this tab). Call \`extract\` first, then retry with a fresh uid.
- \`timeout\` on \`wait_for\` — page slow or target wrong. \`extract\` to see current state; retry
  once with larger \`timeoutMs\` if the page is still loading; otherwise adjust the approach.
- \`debugger_attach_failed\` — DevTools open on the tab. **Terminal**.
- \`internal_error\` — platform failure. **Terminal** (treat as such).

"Terminal" means: stop pursuing this plan. How to escalate depends on your role as a caller — see
your role-specific instructions for the correct delivery format.`;

export const browserServerConfig: ServerToolConfig = {
  name: TOOL_NAME_BROWSER,

  instructions: async (deps: ToolBuildDeps) => {
    if (!deps.browserBridge) return "";
    return BROWSER_TOOL_INSTRUCTIONS;
  },

  createTools: async (deps: ToolBuildDeps): Promise<ToolSet> => {
    if (!deps.browserBridge) return {};

    const bridge = deps.browserBridge;

    const browser = defineTool({
      description: [
        "Read information from the user's logged-in Chrome tab via the Aibuddy Browser Extension.",
        "Single tool with an action discriminated union — pick one action per call from: navigate, click, type,",
        "press_key, scroll, screenshot, extract, collect, wait_for, get_tabs, open_tab, close_tab.",
        "Sessions are auto-created on first action per tab; no approval step. The extension rejects blocklisted",
        "domains with domain_blocked (terminal). Prefer extract for a page and collect for a multi-page list;",
        "use screenshot only when vision is truly needed.",
      ].join(" "),
      inputSchema: zodSchema(browserToolInputSchema),
      execute: async (input, { abortSignal, context }) => {
        const { taskId } = context;
        const action = (input as { action: BrowserAction }).action;
        // Forward the AI SDK's per-call abort signal so Stop now / parent-agent cancel
        // cleanly cancels an in-flight BUA action instead of waiting out the pool timeout.
        const result = await bridge.request(action, abortSignal);
        // Live progress for the extension's floating ball / sidepanel — one milestone
        // per action with the outcome. Errors include the extension error message so
        // "click · domain_blocked" is self-explanatory.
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

  compact: ({ input, output }) => {
    const action = (input as { action?: BrowserAction } | undefined)?.action?.type;
    const o = output as Record<string, unknown>;
    if (!o.ok) return compacted({ output: { ok: false, action, error: o.error } });

    const result = o.result as Record<string, unknown> | undefined;
    if (action === "screenshot" && result && typeof result.dataUrl === "string") {
      return compacted({ output: { ok: true, action, captured: true, byteEstimate: result.dataUrl.length } });
    }
    if (action === "extract" && isExtractResult(result)) {
      // On compaction, markdown is the highest-signal part. Drop `text` entirely (it's
      // just innerText noise) and aggressively trim markdown + the elements list. The
      // agent doesn't need to re-read the same page on every turn — if it does need
      // the full view again, it can call extract.
      const md = result.markdown;
      const trimmedMd = md.length > 1500 ? `${md.slice(0, 1500)}\n…[compacted ${md.length - 1500} chars]` : md;
      const output: Record<string, unknown> = {
        ok: true,
        action,
        markdown: trimmedMd,
        elementsCount: result.elements.length,
        markdownLength: md.length,
      };
      // Obstacle is tiny and load-bearing — always keep it. A compacted extract that
      // dropped the obstacle field would look normal to the agent on re-read and it
      // might happily loop again into the same auth wall.
      if (result.obstacle) output.obstacle = result.obstacle;
      return compacted({ output });
    }
    if (action === "collect" && result && typeof result === "object") {
      // The collected rows are the payload — but once the agent has read them to
      // build its answer, re-reading all of them on later turns is wasteful. Keep a
      // short sample + the counts; the stoppedReason/obstacle stay (load-bearing).
      const items = Array.isArray(result.items) ? result.items : [];
      const KEEP = 10;
      const output: Record<string, unknown> = {
        ok: true,
        action,
        pages: result.pages,
        itemsCount: items.length,
        truncated: result.truncated,
        stoppedReason: result.stoppedReason,
        items: items.slice(0, KEEP),
      };
      if (items.length > KEEP) output.itemsCompacted = items.length - KEEP;
      if (result.obstacle) output.obstacle = result.obstacle;
      if (typeof result.fieldMissRate === "number") output.fieldMissRate = result.fieldMissRate;
      return compacted({ output });
    }
    if (action === "evaluate" && result && typeof result === "object") {
      const r = result as Record<string, unknown>;
      // Values up to 8KB already fit fine; compaction only trims ones over ~1KB that
      // could dominate the step's visible output on re-read.
      if (typeof r.value === "string" && r.value.length > 1000) {
        return compacted({
          output: { ok: true, action, type: r.type, value: r.value.slice(0, 1000) + "…[compacted]" },
        });
      }
      if (r.truncated && typeof r.preview === "string" && r.preview.length > 1000) {
        return compacted({
          output: { ok: true, action, type: r.type, truncated: true, preview: r.preview.slice(0, 1000) + "…" },
        });
      }
      return skipCompaction;
    }
    return skipCompaction;
  },

  toClientOutput: (output) => {
    const o = output as Record<string, unknown>;
    if (!o.ok) return o;
    const action = o.action;
    const result = o.result as Record<string, unknown> | undefined;
    if (action === "screenshot" && result && typeof result.dataUrl === "string") {
      return { ok: true, action, dataUrl: result.dataUrl };
    }
    if (action === "extract" && isExtractResult(result)) {
      // Client side (sidepanel / chat view) gets Markdown + a compact elements preview
      // for audit. dataUrl-sized payloads are reserved for screenshot.
      const out: Record<string, unknown> = {
        ok: true,
        action,
        markdown: result.markdown,
        markdownLength: result.markdown.length,
        elements: result.elements.slice(0, 50),
        elementsCount: result.elements.length,
      };
      if (result.obstacle) out.obstacle = result.obstacle;
      return out;
    }
    if (action === "collect" && result && typeof result === "object") {
      const r = result as Record<string, unknown>;
      const items = Array.isArray(r.items) ? r.items : [];
      const out: Record<string, unknown> = {
        ok: true,
        action,
        pages: r.pages,
        items: items.slice(0, 50),
        itemsCount: items.length,
        truncated: r.truncated,
        stoppedReason: r.stoppedReason,
      };
      if (r.obstacle) out.obstacle = r.obstacle;
      if (typeof r.fieldMissRate === "number") out.fieldMissRate = r.fieldMissRate;
      return out;
    }
    return o;
  },
};

function isExtractResult(value: unknown): value is BrowserExtractResult {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return typeof v.markdown === "string" && typeof v.text === "string" && Array.isArray(v.elements);
}

/** Best-effort domain extraction for milestone events — only `navigate` / `open_tab` carry a URL. */
function extractDomain(action: BrowserAction): string | undefined {
  if (action.type !== "navigate" && action.type !== "open_tab") return undefined;
  try {
    return new URL(action.url).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}
