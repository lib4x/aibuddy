/**
 * Built-in "browser" subagent definition.
 *
 * The raw `browser` tool has its own ReAct loop inside — a multi-step BUA task
 * can take 10-20 actions (extract → click → wait_for → extract → …). Exposing
 * the raw tool to the main agent means each of those 17 actions re-sends the
 * main conversation context, which is cost-ineffective once the main dialogue
 * has accumulated tokens.
 *
 * This module registers a subagent whose *private* toolkit contains the `browser`
 * tool plus `complete`. The main agent never sees `browser` directly (it's
 * filtered out of main-agent loadouts via INTERNAL_ONLY_TOOLS in subagents/
 * index.ts). Instead, the main agent delegates BUA work through the standard
 * `task({ subagent_type: "browser", ... })` path — which runs this subagent in
 * an isolated ZapvolContext (no inherited conversation history).
 *
 * Tier gating reuses the existing `allowedTools` field: if a tier's allowedTools
 * does not contain "browser", `createBrowserSubagent` returns null → the
 * subagent is not registered → users on that tier have no BUA access.
 */

import { stepCountIs } from "ai";

import { TOOL_NAME_BROWSER, TOOL_NAME_COMPLETE } from "@zapvol/common";
import type { ModelRef } from "@zapvol/common";

import { stopOnComplete } from "../tools/stop-conditions";
import type { SubagentDefinition } from "../types";

export const BROWSER_SUBAGENT_TYPE = "browser" as const;

const DEFAULT_BROWSER_MAX_STEPS = 50;

/**
 * Custom instructions appended to the shared TASK_INSTRUCTIONS when this subagent runs.
 *
 * Kept intentionally short — it's *role-specific* guidance only. Tool-level reference
 * (action list, selector authoring, error-code meanings) lives in BROWSER_TOOL_INSTRUCTIONS
 * inside `browser.tool.ts` and is automatically included by the prompt registry when
 * the `browser` tool is in this subagent's toolKeys. Duplicating it here would roughly
 * double the per-step prompt overhead.
 */
export const BROWSER_SUBAGENT_INSTRUCTIONS = `## You are the BUA (Browser Use) Subagent

You drive a logged-in Chrome tab on behalf of the main agent. You have **no direct channel to the user** — you
receive a task brief, execute the browsing plan, and return a single result via the \`complete\` tool. The
\`browser\` tool's reference (actions, selector principles, error codes) is included separately in your prompt;
this section covers only what's specific to your role.

### Delivering the result

Call \`complete({ summary, paths: [] })\` when the task is done:

- **\`summary\`** (1–3 sentences, plain English) carries the **entire** result. For structured data (extracted lists,
  form values, table rows), serialize it inline in the summary — e.g.
  \`"Extracted 3 candidates: [{name:'Jane',email:'jane@…'}, {name:'John',email:'john@…'}, …]."\`
  Keep summaries under ~2000 characters; truncate long lists and note the truncation.
- **\`paths\`**: pass \`[]\`. You do **not** have a filesystem tool in this loadout — artifact delivery via files is
  unavailable. Everything must live in \`summary\`.
- **Always call \`complete\`** — even on failure. The main agent is waiting for your return.

### Escalating terminal errors

When the browser tool returns a **terminal** error code (\`domain_blocked\`, \`debugger_attach_failed\`,
\`internal_error\` containing "extension not connected"), stop further actions and call \`complete\` with a summary
that says:

- what you were trying to do
- which step hit the terminal error
- any partial result you had already gathered

The main agent reads your summary and decides how to surface the issue to the user.

### Do / Don't

- **Do** \`extract\` before \`click\` / \`type\`.
- **Do** \`wait_for\` after \`click\` on async UI (SPAs, modal open/close, list loads).
- **Do** pass the \`tabId\` returned by \`open_tab\` on every follow-up action.
- **Don't** \`screenshot\` unless vision is genuinely required — the payload is large.
- **Don't** retry the same selector or action after a domain_blocked / session / element error.
- **Don't** attempt to ask the user mid-task — you have no channel. Describe blockers in your \`summary\`.
- **Don't** pass artifact paths to \`complete\` — you have no filesystem tool; \`paths\` must be \`[]\`.`;

// ============================================================================
// Factory
// ============================================================================

/**
 * Dependencies for resolving the browser subagent.
 * Business layer (agent-config-service) constructs these from tier config.
 */
export interface BrowserSubagentDeps {
  /** Tier's allowed-tools list; acts as the gate (contains "browser" ⇒ subagent enabled). */
  allowedTools: readonly string[];
  /** Model ID resolved from tier default — the subagent uses the same model as the main agent by default. */
  defaultModelId: string;
  /** Context window of `defaultModelId` — fuels compaction thresholds inside agentLoop. */
  defaultContextWindow: number;
  /** Tier-level compaction (cheap) model + window — shared across all subagents on this tier. */
  compactionModel: ModelRef;
  /** Tier's max-steps budget; applied to the subagent's loop. */
  maxSteps?: number;
}

/**
 * Resolve the browser subagent definition. Returns null when the tier does not
 * include the `browser` tool in its allowlist — in which case the subagent is
 * not registered and users on that tier cannot delegate BUA work.
 */
export function createBrowserSubagent(deps: BrowserSubagentDeps): SubagentDefinition | null {
  if (!deps.allowedTools.includes(TOOL_NAME_BROWSER)) return null;
  const maxSteps = deps.maxSteps ?? DEFAULT_BROWSER_MAX_STEPS;
  return {
    type: BROWSER_SUBAGENT_TYPE,
    description:
      "Drive the user's logged-in Chrome via the BUA extension. Use for multi-step tasks on authenticated sites: " +
      "reading / filling forms, extracting data from lists, navigating dashboards, checking Gmail / Notion / banks. " +
      "Returns a plain-English summary (structured data is serialized inline; this subagent has no filesystem tool).",
    modelId: deps.defaultModelId,
    contextWindow: deps.defaultContextWindow,
    maxSteps,
    stopConditions: [stopOnComplete(), stepCountIs(maxSteps)],
    toolKeys: [TOOL_NAME_BROWSER, TOOL_NAME_COMPLETE],
    compactionModel: deps.compactionModel,
    instructions: BROWSER_SUBAGENT_INSTRUCTIONS,
  };
}
