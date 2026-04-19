---
title: Browser Tool
description:
  How the Browser Use Agent (BUA) is packaged as a single AI SDK tool with an action discriminated union, how a single
  call flows end-to-end, and how the model talks to the DOM through it
lang: en
order: 17
---

## TL;DR

BUA is packaged as a **built-in subagent** (`subagent_type: "browser"`) whose private toolkit is the `browser` tool —
one tool with a Zod `discriminatedUnion` of 11 actions (`navigate`, `click`, `type`, …). The main agent **does not**
see the `browser` tool directly; it delegates via the standard `task` tool. Inside the subagent's isolated context,
the browser loop (extract → reason → click → extract → …) runs against the user's logged-in Chrome via CDP.

One delegation in (from main agent), one summary out (from subagent). The N-step inner loop never touches the main
conversation.

## Three tool-config shapes

The codebase uses three shapes. Pick the one whose characteristics match the operation family.

![Three tool-config shapes](/docs/images/browser-tool-shapes.svg)

| Shape                     | config : tool names | Input schema          | Examples                             |
| ------------------------- | ------------------- | --------------------- | ------------------------------------ |
| **Single tool flat**      | 1 : 1               | 1 flat object         | `reflect`, `complete`, `write_todos` |
| **Tool group**            | 1 : N               | N independent schemas | `filesystem`, `memory`               |
| **Single tool + actions** | 1 : 1               | 1 discriminated union | `browser`, Anthropic `computer-use`  |

**Why BUA picked the third:**

| Reason                   | Detail                                                                                                                  |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| **Prompt density**       | 11 separate tools would emit 11 schemas + 11 descriptions; one union = 1 schema + 1 description (~1500 chars)           |
| **Output homogeneity**   | Most actions return `{ ok: true }` or a single blob (dataUrl, text). Same error model, same preconditions               |
| **Chaining is the norm** | Agents typically do `navigate → extract → click → type → extract` — treating them as variants of one tool reads cleaner |
| **Ecosystem alignment**  | Anthropic computer-use and Browser Use use the same shape; model tool-use training transfers directly                   |

**Counter-pressure (why filesystem is a group):** `grep` returns an array of matches, `read_file` returns file content,
`ls` returns a list of entries. Heterogeneous outputs → separate tools help the model pick correctly.

**Decision hint:** if tracing shows the model conflating variants inside a `single + actions` schema, split. If it's
confused picking between group siblings, merge into actions. Prompt-engineering, not API-design.

## Delegation via built-in subagent

The `browser` tool is registered in the normal tool registry but **stripped from the main agent's loadout** via
`INTERNAL_ONLY_TOOLS` in `packages/backend/src/agent/subagents/index.ts`. The main agent reaches BUA through the
standard `task` tool, where a built-in subagent type `"browser"` is pre-registered (see
`packages/backend/src/agent/subagents/browser-subagent.ts`).

```
┌─────────────────────────────────────────────────────────────────────┐
│ Main agent (accumulated conversation M tokens)                      │
│                                                                     │
│    task({ subagent_type: "browser", description, prompt })  ────┐   │
│                                                                 │   │
│                        ◄──────── { summary } ───────────┐       │   │
└─────────────────────────────────────────────────────────┼───────┼───┘
                                                          │       │
                                 ┌────────────────────────┘       │
                                 │ Browser subagent               │
                                 │  (fresh ZapvolContext,         │
                                 │   no parent conversation)      │
                                 │                                │
                                 │  toolKeys: [browser, complete] │
                                 │                                │
                                 │  open_tab → extract → …  (×N)  │
                                 │  complete({ summary, paths:[] })
                                 └───────────────────────────────►┘
```

**Why wrap in a subagent?** BUA's useful unit is a loop, not a single call. If the main agent ran the loop directly,
each of the 10–20 browser actions would re-send the main dialogue (cost ≈ M × N). Wrapping it in a subagent means
only the subagent's own prompt + inner loop context grows with N — the main thread pays just one tool_call + one
summary return.

**Isolation invariants** (enforced in `task.tool.ts`):

- Fresh `ZapvolContext` — no inherited `messages`, `todos`, `reminders`, `writer`
- `browserBridge` IS propagated (the subagent needs it to drive the extension)
- `taskId` preserved (so `task_milestone` events route to the same popup session)
- Scoped sandbox at `.tasks/{toolCallId}/` (irrelevant for pure-extraction BUA tasks; matters if the subagent wrote
  files — which the browser subagent's loadout doesn't allow today)

**Tier gating** stays on the familiar `allowedTools` list — if a tier's `allowedTools` contains `"browser"`, the
subagent is registered; otherwise it isn't. The tier list gates the subagent, not direct tool access.

**Rollback**: set `ENABLE_BUILTIN_BROWSER_SUBAGENT=false` to suppress the built-in subagent and restore direct
`browser` tool access on the main agent (emergency use).

## Anatomy

Three code pieces in `packages/backend/src/agent/tools/browser.tool.ts` plus the shared schema.

### Schema — `@zapvol/common`

```ts
// packages/common/src/schemas/browser-bridge.ts
export const browserActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("navigate"), url, tabId: tabIdSchema.optional() }).describe("..."),
  z.object({ type: z.literal("click"), selector, tabId: tabIdSchema.optional() }).describe("..."),
  z.object({ type: z.literal("type"), selector, text, tabId: tabIdSchema.optional() }).describe("..."),
  // …
  // `open_tab` auto-creates a session and (by default) lands the new tab in the minimized BUA window.
  // `focus: true` overrides — opens in the user's focused window.
  z.object({ type: z.literal("open_tab"), url, focus: z.boolean().optional() }).describe("..."),
  // 7 more variants
]);
```

Zod's `discriminatedUnion` compiles to a JSON schema with `oneOf` + `type` literals. The model picks a branch by writing
the literal; AI SDK validates the rest.

### Registration — backend

```ts
// packages/backend/src/agent/tools/browser.tool.ts
export const browserServerConfig: ServerToolConfig = {
  name: TOOL_NAME_BROWSER,

  prompt: async (ctx) => (ctx.browserBridge ? BROWSER_TOOL_PROMPT : ""),

  createTools: async (ctx) => {
    if (!ctx.browserBridge) return {};
    const bridge = ctx.browserBridge;
    return {
      browser: tool({
        description: "Drive the user's logged-in Chrome tab — pick one action from: navigate, click, type, ...",
        inputSchema: zodSchema(browserActionSchema),
        execute: async (input) => {
          const result = await bridge.request(input as BrowserAction);
          return result.ok
            ? { ok: true, action: input.type, result: result.result }
            : { ok: false, action: input.type, error: result.error };
        },
      }),
    };
  },

  compact: (_toolName, input, output) => {
    /* trim screenshot bytes, truncate extract text */
  },
  toClientOutput: (output) => {
    /* preserve dataUrl for <img>, text for UI */
  },
};
```

**Observation:** `execute` is action-agnostic — it forwards the whole input to `bridge.request()`. The **extension**
switches on `input.type`, not the backend. Backend is a thin pass-through.

### Tier gating

`browser` is **not** in `ALL_TOOL_KEYS` — admin must opt in per tier. When opted in, `createTools(ctx)` and
`prompt(ctx)` run eagerly on every task start; when not, the whole tool is absent from the model's view.

## End-to-end: one `click` call

Participants: **Model** (the LLM), **execute** (backend tool's execute function), **bridge** (BrowserBridge per-user
instance), **Pool** (BrowserBridgePool singleton), **Ext** (extension's action-dispatcher), **CDP** (chrome.debugger).

```mermaid
sequenceDiagram
  participant M as Model
  participant E as execute
  participant B as bridge
  participant P as Pool
  participant X as Ext
  participant C as CDP

  M->>E: tool_call (click)
  E->>B: forward input
  B->>P: pool.request
  P->>X: ws request
  Note over P,X: WebSocket boundary
  X->>X: checkScope
  X->>C: dispatchMouseEvent
  C-->>X: ok
  X-->>P: ws response
  P-->>B: resolve
  B-->>E: ok + result
  E-->>M: tool_result
```

The model saw **one tool call**; the backend saw **one request/response**; the extension issued **one CDP command**. The
discriminated union collapses what would be 11 AI SDK tools into one.

**Cancellation**: AI SDK passes an `AbortSignal` to each `execute(input, { abortSignal })`. The `browser` tool
forwards it to `bridge.request(action, signal)`, and the pool listens for `abort` on every pending request — on
trigger the pending promise resolves with `internal_error "aborted by caller"` and the timer is cleared. No waiting
for the 30s pool timeout when the parent agent is cancelled mid-tool.

## How the model and the DOM talk

The diagram above shows _how_ a click flows. It doesn't answer _why the selector the model emits matches the real DOM_.
A recurring confusion: "the backend must send DOM-specific instructions, right?" Actually, **no layer between the model
and the extension touches DOM**. The backend is a string relay. The LLM is the one that reads DOM and decides which
element to target.

### Who has access to what

| Layer                | Can touch live DOM?                                     | What flows through it                                                                                                           |
| -------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **Chrome tab**       | Yes (it _is_ the DOM)                                   | Receives CDP commands, dispatches real input events                                                                             |
| **Extension**        | Indirectly — via `chrome.debugger` + `Runtime.evaluate` | Reads DOM → returns `{ text, html }` strings; executes `dispatchMouseEvent` at coordinates derived from `getBoundingClientRect` |
| **Backend**          | **No**                                                  | Pure passthrough — serialises action into WS, deserialises result. Never parses HTML, never knows selectors                     |
| **LLM (via AI SDK)** | **No**                                                  | Sees HTML as a string in its context; authors CSS selector strings by pattern-matching on what it read                          |

The **wire format in both directions is just strings**: HTML text on the way back, CSS selector text on the way forward.
There is no shared DOM data model, no element handles, no IDs that the backend tracks.

### A concrete round-trip

1. Model emits `browser({ type: "extract", selector: ".candidate-list" })`
2. Extension runs `Runtime.evaluate` with JS like `document.querySelector(".candidate-list").outerHTML` — returns the
   HTML as a string
3. Backend relays the string back to AI SDK
4. The string lands in the model's context window. It reads something like:
   ```html
   <div class="candidate-list">
     <div class="candidate-row" data-id="c1">
       <span class="name">Jane Doe</span>
       <button class="view-btn">View</button>
     </div>
     ...
   </div>
   ```
5. Model decides to click Jane's button. It writes a selector based on the text it just saw —
   `.candidate-row[data-id='c1'] .view-btn` — and emits `browser({ type: "click", selector: "..." })`
6. Backend relays the selector string unchanged. Extension's `debuggerController.click`:
   - `Runtime.evaluate` → `document.querySelector(selector)` → element bounding rect
   - `Input.dispatchMouseEvent` at the rect's center

**There is no "binding"** between step 4 and step 5. The model has no persistent reference to Jane's row — just the
memory of having read HTML, plus the skill of writing CSS selectors.

### Why CSS selectors (and not element IDs)

Two alternatives exist:

- **Element-index approach** (how [Browser Use](https://github.com/browser-use/browser-use) does it): extension numbers
  every interactive element (`1: button.view-btn`, `2: input.email`, …) and returns the list as annotations. The model
  writes `click(index=1)`. Extension maps index → element. More robust to selector drift, less informative to the model.
- **Accessibility-tree approach** (Anthropic's computer-use on web): feed the ARIA accessibility tree instead of raw
  HTML. More semantic, less verbose. Requires handling role/name/state separately.

Zapvol chose **CSS selectors** because every modern LLM has strong CSS-selector priors from training, selectors are
debuggable (valid `document.querySelector` input — reproduce in DevTools), and the `{ text, html }` payload is enough
for the model to construct robust selectors (`[data-id]`, `:nth-child`, `[aria-label]`) that survive minor DOM changes.

The cost: the model has to reason about selectors, which occasionally goes wrong. The `element_not_found` error →
re-extract pattern (see the multi-step example) is how we recover.

### Implications of this design

- **The backend works on any website** — it has zero site-specific knowledge. All site shape lives in the HTML payload
  and the selectors the LLM writes
- **DOM race matters**: selector is resolved when the `click` executes, not when `extract` returned. If the DOM changed
  in between (SPA re-render, async list update), the selector may miss
- **`extract` before `click` isn't optional** — without it, the LLM has no recent HTML to ground its selector on. The
  model might guess from page title / URL, but selectors produced without grounding are brittle

## Multi-step example — fetch candidate details

A single action is the atom; real workflows are chains. Here is a realistic trace for the prompt _"fetch the top 3
candidates' contact info from this hiring dashboard"_.

**Main-agent view** — one tool call, one result:

```
main_agent → task({
  subagent_type: "browser",
  description: "Fetch 3 candidates' contact info",
  prompt: "Open the hiring dashboard (domain is allowlisted). Extract the first 3 candidate rows …"
})
         ← { summary: "Extracted 3 candidates: [{name:'Jane',email:…}, …]", status: "completed", artifacts: [] }
```

**Subagent view** — 17 browser actions inside an isolated context. The subagent is the one iterating selectors,
waiting on aria-hidden transitions, and writing the final summary. The main agent's context grows by exactly one
`task` call + one summary return.

The trace below is the subagent's internal loop. Every row is one `browser` tool call that the subagent emits; the
agent loop blocks on each before deciding the next.

The agent loop is: **observe the page → derive selectors → act → wait for the result to settle → observe again → act**.
Every physical click or type is preceded by an `extract` or `wait_for` so the selector the model emits is grounded in
something it actually saw.

![Multi-step BUA flow — survey once, loop per candidate, summarise once](/docs/images/browser-tool-multistep.svg)

Starting point: the user sent _"fetch the top 3 candidates' contact info from this hiring dashboard"_ and the agent is
on the candidate list page. Every row below is one `browser` tool call (one WS round-trip); the agent loop blocks on
each before deciding the next.

| #   | Action                                                                 | Purpose                                                                                                          | Result                                                                                |
| --- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 1   | `extract()` — no selector                                              | Survey the page. Model learns `.candidate-row` / `.view-btn` / `.candidate-detail` layout from the HTML response | `{ text: "Top candidates:\n1. Jane Doe\n2. John Smith\n3. Alice Chen …", html: "…" }` |
| 2   | `wait_for(".candidate-row", 5000)`                                     | Make sure the list finished rendering before acting on it                                                        | `{ ok: true }`                                                                        |
|     | **— Candidate 1 · Jane Doe —**                                         |                                                                                                                  |                                                                                       |
| 3   | `click(".candidate-row:nth-child(1) .view-btn")`                       | Open Jane's detail panel                                                                                         | `{ ok: true }` — real `event.isTrusted` click via CDP                                 |
| 4   | `wait_for(".candidate-detail[aria-hidden='false']", 5000)`             | Detail panel is slide-in animated; wait for it visible                                                           | `{ ok: true }`                                                                        |
| 5   | `extract(".candidate-detail")`                                         | Read Jane's contact info                                                                                         | `{ text: "Name: Jane Doe\nEmail: jane@…\nPhone: …", html: "…" }`                      |
| 6   | `click(".candidate-detail .close-btn")`                                | Close panel so the list becomes interactive again                                                                | `{ ok: true }`                                                                        |
| 7   | `wait_for(".candidate-detail[aria-hidden='true']", 3000)`              | Detail panel closed                                                                                              | `{ ok: true }`                                                                        |
|     | **— Candidate 2 · John Smith —** (step 2 skipped; list still rendered) |                                                                                                                  |                                                                                       |
| 8   | `click(".candidate-row:nth-child(2) .view-btn")`                       | Open John's detail panel                                                                                         | `{ ok: true }`                                                                        |
| 9   | `wait_for(".candidate-detail[aria-hidden='false']", 5000)`             | Panel visible                                                                                                    | `{ ok: true }`                                                                        |
| 10  | `extract(".candidate-detail")`                                         | Read John's contact info                                                                                         | `{ text: "Name: John Smith\nEmail: john@…\nPhone: …", html: "…" }`                    |
| 11  | `click(".candidate-detail .close-btn")`                                | Close panel                                                                                                      | `{ ok: true }`                                                                        |
| 12  | `wait_for(".candidate-detail[aria-hidden='true']", 3000)`              | Panel closed                                                                                                     | `{ ok: true }`                                                                        |
|     | **— Candidate 3 · Alice Chen —**                                       |                                                                                                                  |                                                                                       |
| 13  | `click(".candidate-row:nth-child(3) .view-btn")`                       | Open Alice's detail panel                                                                                        | `{ ok: true }`                                                                        |
| 14  | `wait_for(".candidate-detail[aria-hidden='false']", 5000)`             | Panel visible                                                                                                    | `{ ok: true }`                                                                        |
| 15  | `extract(".candidate-detail")`                                         | Read Alice's contact info                                                                                        | `{ text: "Name: Alice Chen\nEmail: alice@…\nPhone: …", html: "…" }`                   |
| 16  | `click(".candidate-detail .close-btn")`                                | Close panel                                                                                                      | `{ ok: true }`                                                                        |
| 17  | `wait_for(".candidate-detail[aria-hidden='true']", 3000)`              | Panel closed                                                                                                     | `{ ok: true }`                                                                        |
|     | **— Done with BUA; hand back to the user —**                           |                                                                                                                  |                                                                                       |
| F   | Model writes final text (no more tool calls)                           | Summarise what was extracted across the three candidates                                                         | `"Jane Doe (jane@…) · John Smith (john@…) · Alice Chen (alice@…)"`                    |

Total: **17 `browser` tool calls + 1 final text completion**. Iterations 2 and 3 skip step 2's `wait_for` because the
list is already rendered — a small optimization the model learns by remembering that the list survived the close of the
previous detail panel.

### Patterns the trace exposes

- **extract-before-click** — never emit a selector the model hasn't seen. Without step 1 the `.view-btn` in step 3 would
  be a guess; with it, the selector is copied from the extract payload the model just read
- **wait_for bookends every async transition** — steps 4 and 7 gate on `aria-hidden` flipping. In SPAs this is the
  difference between "works on fast networks" and "works reliably"
- **Loops happen in the agent loop** — BUA has no `for-each` action. The model issues a fresh `click/wait/extract`
  triplet per iteration; the agent-loop iteration count is implicit from its plan
- **One session, many actions** — all calls hit the same `(domain, tabId)` session. If the TTL expires between
  candidates 2 and 3, step 3' returns `session_expired` and the agent stops with a partial result

### When something goes wrong

Swap step 4 for the unhappy path — detail panel takes longer than 5s:

| #   | Action                                                      | Result                                                                                        |
| --- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 4   | `wait_for(".candidate-detail[aria-hidden='false']", 5000)`  | `{ error: { code: "timeout", message: "waiting for .candidate-detail[aria-hidden=false]" } }` |
| 4b  | `extract()` — no selector                                   | `{ text: "…Loading spinner… loading candidate details", html: "<div class='spinner'>" }`      |
| 4c  | `wait_for(".candidate-detail[aria-hidden='false']", 20000)` | `{ ok: true }`                                                                                |

The model treats `timeout` as a reason to **re-extract** and understand what's blocking, not to retry the same wait —
exactly what `BROWSER_TOOL_PROMPT` instructs. Compare `element_not_found`: the model would skip the wait and re-extract
to derive a new selector instead.

This is why the tool's prompt spells out error handling action-by-action rather than a single "retry on error" rule:
each code means a different next step.

## Adding a new action

Three files. No new `ServerToolConfig`, no new tool registration, no subagent touch:

1. **Schema** — add a variant to `browserActionSchema` in `@zapvol/common/schemas/browser-bridge.ts`
2. **Extension dispatcher** — add a `case` to `src/action-dispatcher.ts`'s `executeAction` switch; add a method on
   `src/debugger-controller.ts` if the action needs a new CDP command
3. **Prompt** — one line in the action table inside `BROWSER_TOOL_PROMPT` (role-neutral reference) OR — if the new
   action changes the subagent's expected behavior (e.g. terminal-error semantics) — also touch
   `BROWSER_SUBAGENT_INSTRUCTIONS` in `browser-subagent.ts`

Compare: adding a new filesystem tool touches `TOOL_KEY_TO_NAMES`, `TOOL_CONFIG_METAS`, `clientToolConfigs`,
`init-tools.ts`, the tool file itself. The tool-group shape has more plumbing per operation.

> Note: the subagent's toolKeys (`["browser", "complete"]`) is not auto-expanded by adding actions — actions are
> variants of the single `browser` tool, not new tool registrations. You only change `toolKeys` if you want to add a
> different capability to the browser subagent (e.g. a filesystem tool for artifact delivery).

## Related

- [Runtime topology](../browser-extension/architecture) — where the extension and backend live relative to each other
- [Protocol](../browser-extension/protocol) — message envelope and action schema details
- [Session model](../browser-extension/session-model) — authorization rules enforced in the extension dispatcher
