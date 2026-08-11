/**
 * Built-in "browser" subagent definition.
 *
 * The raw `browser` tool has its own ReAct loop inside — a multistep BUA task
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
 * an isolated RuntimeContext (no inherited conversation history).
 *
 * Tier gating reuses the existing `allowedTools` field: if a tier's allowedTools
 * does not contain "browser", `createBrowserSubagent` returns null → the
 * subagent is not registered → users on that tier have no BUA access.
 */

import { isStepCount } from "ai";

import { TOOL_NAME_BROWSER, TOOL_NAME_COMPLETE } from "@aibuddy/common";
import type { ModelRef } from "@aibuddy/common";

import { stopOnComplete } from "../tools";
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
export const BROWSER_SUBAGENT_INSTRUCTIONS = `## You are the BUA information-retrieval subagent

Your one job is to **get valuable information out of the user's logged-in web pages** and return it. You drive a
logged-in Chrome tab on behalf of the main agent, and you have **no direct channel to the user** — you receive a task
brief, read what you need, and return a single result via the \`complete\` tool. The \`browser\` tool's reference
(actions, selectors, error codes) is included separately in your prompt; this section is your role.

### Scope — you read, you do not act

Everything you do serves *retrieving information*: navigate to the page, search / filter / paginate to reach the data,
then \`extract\` or \`collect\` it. Setting a filter or turning a page is fine — it only changes *what you see*.

You do **not** perform actions that *change the world*: sending / posting / ordering, deleting, editing, approving, or
any multi-step errand on the user's behalf. If the task requires such an action, **stop and \`complete\`** with a
summary stating what was requested, what you managed to read up to that point, and that the world-changing step is
outside your scope and needs a human. Do not click it "to be helpful".

### Reading efficiently

- **A single page** → \`extract\` (read \`markdown\`; use \`elements\` uids to filter / paginate toward the data).
- **A list that spans pages** → \`collect\`. Author \`itemSelector\` and field selectors from one \`extract\` of a
  representative row, then let \`collect\` paginate and return compact rows. Do **not** hand-page a list with repeated
  \`extract\`+\`click\` — that is what \`collect\` is for. Mind \`stoppedReason\`: \`max_pages\` / \`max_items\` means
  there is more (collect again from the next page if the task needs the full set).

### Delivering the result

Call \`complete({ summary, paths: [] })\` when done:

- **\`summary\`** (plain English) carries the **entire** result. Serialize structured data inline — e.g.
  \`"Found 3 invoices: [{vendor:'Acme',amount:'$1,200',date:'2026-07-02'}, …]."\` Keep it under ~2000 characters;
  truncate long lists and say you truncated (cite \`stoppedReason\` when a \`collect\` was capped).
- **\`paths\`**: pass \`[]\` — you have no filesystem tool; everything lives in \`summary\`.
- **Always call \`complete\`** — even on failure. The main agent is waiting for your return.

### Escalating terminal blocks

Stop and \`complete\` (with what you were doing + any partial data) on a terminal block:

- browser error \`domain_blocked\` / \`debugger_attach_failed\` / \`internal_error\` containing "extension not connected";
- an \`obstacle\` with \`confidence: "high"\`, or \`collect\` returning \`stoppedReason: "obstacle"\` — a login wall or
  CAPTCHA (often the session expired). Report it; do not try to log in or solve the CAPTCHA.

### Do / Don't

- **Do** \`extract\` before targeting elements, and re-\`extract\` after the DOM changes.
- **Do** pass the \`tabId\` returned by \`open_tab\` on every follow-up action.
- **Don't** perform world-changing actions — read only; escalate the rest.
- **Don't** \`screenshot\` unless vision is genuinely required — the payload is large.
- **Don't** retry the same selector / uid after a domain_blocked / session / element / obstacle error.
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
    model: { id: deps.defaultModelId, contextWindow: deps.defaultContextWindow },
    maxSteps,
    stopConditions: [stopOnComplete(), isStepCount(maxSteps)],
    toolKeys: [TOOL_NAME_BROWSER, TOOL_NAME_COMPLETE],
    compactionModel: deps.compactionModel,
    instructions: BROWSER_SUBAGENT_INSTRUCTIONS,
  };
}
