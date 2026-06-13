---
title: Token Estimation
description:
  Token estimation is the bedrock for compaction triggers and budget math — get it wrong and you crash at the hard cap.
  Anthropic doesn't publish Claude's tokenizer, so the project uses GPT-4o's o200k_base as a proxy; this piece walks
  where the bias comes from, how framing constants close the gap, what the current error envelope is, and at which layer
  callers should absorb the residual.
lang: en
order: 5
---

## Get it wrong, crash at the hard cap

`compaction/budget.ts` computes `wEff = W - W_system - W_tools - OUTPUT_RESERVED`, and every compaction trigger derives
from that number. If `estimateTokens` systematically undershoots, `trigger` lands at a position the request **actually
can't fit**, and the next LLM call hits Anthropic's hard limit with an API error. This is not an abstract engineering
hygiene issue — it's an observable failure that crashes a long-running agent loop at one specific step.

The only way to compute Claude tokens exactly is Anthropic's `count_tokens` API. But that adds 100-300ms of network
round-trip to every `prepareStep`, plus a hard dependency on an external API — unacceptable for the hot path. So the
project takes the **estimate + regression test** approach: use GPT-4o's `o200k_base` as a proxy tokenizer, do per-block
dispatch to cover framing, and measure the residual envelope against Anthropic `count_tokens` as ground truth.

## Three error sources

Comparing `estimateTokens(data)` against Anthropic `count_tokens` reveals errors from three **structurally distinct**
buckets — naming them is what lets you decide where to act.

**Bucket A — Cross-tokenizer baseline bias (−12% to −28%)**

`o200k_base` is the BPE OpenAI trained for GPT-4o; Claude uses its own unpublished tokenizer. Observed pattern:

| Content type             | Bias | Why                                                              |
| ------------------------ | ---- | ---------------------------------------------------------------- |
| English prose            | −12% | Both BPEs are tight on English — divergence is smallest          |
| Code / JSON (symbol-heavy) | −22% | Claude's tokenizer splits punctuation more finely                |
| Chinese / CJK            | −28% | o200k optimized for CJK already, but Claude still splits finer  |

This is the **plain-text floor** — the same string just tokenizes differently in the two BPEs. Can't close it without
swapping tokenizers.

**Bucket B — Wire framing overhead**

Anthropic adds fixed envelopes per message and per content block at the wire layer (role markers, type wrappers,
boundary identifiers). The tokenizer can't see these — they only show up when the request is actually sent and
Anthropic reports back the full `input_tokens`.

Reverse-engineered from `count_tokens`, the framing constants in `packages/backend/src/utils/token-utils.ts`:

```ts
const MESSAGE_FRAMING_TOKENS = 4;      // per-message envelope
const TEXT_BLOCK_FRAMING_TOKENS = 5;   // per text / reasoning block
const TOOL_USE_FRAMING_TOKENS = 30;    // per tool_use block
const TOOL_RESULT_FRAMING_TOKENS = 25; // per tool_result block
```

These are empirical, may drift across model releases, but are **model-independent** within a family — all current Claude
models share the tokenizer, so one set of constants covers them all.

**Bucket C — Tools-mode overhead**

This is the largest single contributor. When the request has a non-empty `tools[]`, Anthropic injects a fixed "tool-use
preamble" into the system block (telling the model the tool-calling protocol), and each tool's schema is encoded in a
format **substantially more verbose than raw JSON** (multiple wrappers around type / properties / required /
description). Empirically each tool's wire footprint is ~2× the raw `JSON.stringify(input_schema)`.

`packages/backend/src/agent/agent-loop.ts` carries three constants that absorb this:

```ts
const TOOLS_MODE_BASE_OVERHEAD = 200;     // one-time preamble when tools[] non-empty
const TOOL_WIRE_FRAMING_TOKENS = 50;      // per-tool envelope
const TOOL_SCHEMA_WIRE_MULTIPLIER = 2.0;  // real schema size = JSON.stringify × this
```

`TOOLS_MODE_BASE_OVERHEAD` only fires when at least one tool is present — empty tools means no preamble.

## How the function dispatches

`estimateTokens(data)` is a polymorphic dispatcher that routes input by shape to different cost paths. **The order
matters**:

1. **Array** — recursive sum (filters null / undefined)
2. **String** — `tokenizeText`, no framing (caller decides whether it's a system prompt or text fragment)
3. **Message-shaped** (has `role`) — `estimateMessageTokens`: adds `MESSAGE_FRAMING_TOKENS` then recurses into content /
   parts
4. **Part-shaped** (has `type`) — `estimateBlockTokens`: dispatches by type to text / tool-call / tool-result / image /
   custom
5. **Ad-hoc object** — strip binary + stringify + tokenize (compat path for `{ input, output }` tool I/O bundles)

Each path adds framing at the right point — that's the value of per-block dispatch. A tool-call block doesn't get
counted as a blob of braces and quotes; an image part doesn't get tokenized by base64 byte length (it returns a fixed
`IMAGE_TOKEN_ESTIMATE = 2000`).

## Current error envelope

Fair comparison against Anthropic `count_tokens` (claude-haiku-4-5) — see
`utils/__tests__/token-utils.real-data.test.ts`. Two consecutive runs produced identical numbers (deterministic):

| Sample                                                | estimate | actual |     err |
| ----------------------------------------------------- | -------: | -----: | ------: |
| English prose                                         |      134 |    152 | **−11.8%** |
| Chinese prose (CJK)                                   |      161 |    222 | **−27.5%** |
| TypeScript code                                       |      132 |    169 | **−21.9%** |
| JSON config                                           |      144 |    187 | **−23.0%** |
| Real agent turn (text + tool-call + tool-result)      |      548 |    831 | **−34.1%** |
| Full request (system + tools + 1 message)             |     1333 |   1395 |  **−4.4%** |
| **TOTAL**                                             | **2452** | **2956** | **−17.1%** |
| MAE                                                   |          |        | **20.5%** |

Two observations matter most.

First, **every sample undershoots**, none overshoots. That's structural — tokenizer bias + missing framing + tools-mode
overhead all push the estimate the same direction.

Second, **Full request is already −4.4%** — that's the shape that production budget math actually uses (system + tools +
messages summed). The Real agent turn at −34% is a mid-loop ReAct accumulated state, but its production impact is
limited (next section explains why).

## Caller-side absorption

`compaction/input-tokens.ts` at step ≥ 2 uses `prevStepTotalTokens + countNextStepInputTokens(rawMsgs)` — the first
term is **Anthropic's actual reported `inputTokens` from the previous step's streaming response**, the second only
counts the pending delta. Estimation error self-corrects toward Anthropic's measurement on every step beyond the first.

Only two places actually depend on pure estimation:

1. **S_1 boundary** (first step): when `prevStepTotalTokens === null`, the full estimate is used. But step 1's `rawMsgs`
   is usually just the initial user message — a small payload where −30% is only a few dozen tokens of absolute error.
2. **`computeBudget`**: `systemTokens` / `toolsTokens` are measured at the start of `agentLoop` and injected into
   deps. These are measured in the Full request shape, and we've established that error is at **−4.4%**.

So the mid-loop tool-heavy −34% **structurally doesn't show up** in production budget calculations.

## How to use the regression baseline

```bash
AI_GATEWAY_API_KEY=...  pnpm --filter @zapvol/backend test:real-tokens
```

This runs `token-utils.real-data.test.ts` — 6 real samples compared against Anthropic `count_tokens` (via Vercel AI
Gateway end-to-end passthrough, free and non-billable), printing an error table and asserting:

- Per-sample absolute error < 40%
- Aggregate absolute error < 22%

CI **should not run this** — it requires an external API key, has ~10s of latency, and depends on Anthropic model
behavior staying stable. Run it locally after touching framing constants. Without the key, `describe.skipIf` skips the
entire block, so it doesn't break the regular test suite.

## When to actually adjust the constants

Adjusting constants is **fixing a production failure**, not optimizing for sport. The decision criterion is an
observable signal, not a feeling of "not accurate enough":

| Signal                                                                            | What to change                                                                  |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Long-running agent hits Anthropic's context-window hard cap                       | Add `wEff *= 0.85` safety margin in `compaction/budget.ts`                      |
| Cache-hit-ratio dashboard reports costs noticeably below billing                  | Same — the dashboard is reading the same low estimate                           |
| Budget error grows after adding / changing a tool schema                          | Re-run `test:real-tokens`; if tool-related, adjust tool constants               |
| Model upgrade (Claude 5 / Opus 5 etc.)                                            | Run `test:real-tokens`; decide if a systematic shift demands a different tokenizer |

**Do not** adjust constants by feel. Every constant change is backed by a `test:real-tokens` number — without that
number, you're shifting compaction-trigger timing across production tasks blind.

## How this relates to other chapters

- [Context Compaction](compaction.md) is the direct consumer: trigger / stop thresholds derive from `estimateTokens`
  output.
- [Prompt Caching](prompt-caching.md) is affected in reverse: the cache-hit-ratio report uses actual tokens from the
  streaming response, so estimation error only affects the planning side (where to place breakpoints), not the billing
  side.
- [Context Management Overview](context-management.md) ties all of these together.
