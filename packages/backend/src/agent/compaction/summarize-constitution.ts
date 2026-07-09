/**
 * 共享的 summarize constitution —— 两个引擎的 summarizer 共用的 prompt + Σ-budget:
 * v1 的 rolling summarizer(`v1/summarize-llm`)与 v3 的 floor summarizer(`v3/summarizer`)。
 * 放在 compaction 根目录(而非某个 engine 目录下),使两个引擎互不 import。
 *
 * `ROLLING_SYSTEM_PROMPT`(system / constitution)—— cache-stable 的结构化模板:APPEND-ONLY 的
 * fact 段落(## Requests / Deliverables / Decisions / Constraints / Ruled out / Findings /
 * Archived),每条 fact 一行,只 reconcile 不删除;`deliverable` 文件路径是 PRIMARY ASSET,永不 drop;
 * 外加单个 OVERWRITE 的 `## Current state`。以资产为中心:保护交付文件句柄 + 用户意图 + 长期
 * constraint,而非过程。LLM 每 turn 重新发出 + reconcile;`SUMMARY_OVER_BUDGET_NOTE` 在超过
 * `SUMMARY_BUDGET_TOKENS` 后启用降级 ladder。
 *
 * `CC_SYSTEM_PROMPT` + `buildSummarizeUserPrompt` 仅 v1 使用(rolling 的 user prompt + 一个 CC A/B
 * 变体);它们与共享 prompt 同处于一个「summarize prompts」模块(v3 干脆不 import 它们)。
 * Prompt 设计(`feedback_prompt_design`):system = constitution(cache-stable);
 * user = per-call 可变内容(当前 summary + 新 turn)。
 */

import type { Turn } from "./types";
import { formatTranscript } from "./utils/transcript";

/**
 * Σ-cap:一旦 rolling summary 超过此 token budget,就告知 summarize 主动压缩(而非仅 append)——
 * 这是启用降级 ladder(`SUMMARY_OVER_BUDGET_NOTE`)的确定性 trigger。它同时也是 per-turn 的
 * 「memory tax」(Task Context 每 turn 重读一次),故更低的 cap 直接降低长任务上的持续成本。
 * 2500 在实际较长的任务上启用降级,同时不影响短 / 正常任务。
 */
export const SUMMARY_BUDGET_TOKENS = 2500;

// ============================================================================
// System prompt —— 跨多次 summarize 保持稳定,cache 友好。
// ============================================================================

export const ROLLING_SYSTEM_PROMPT = `\
# Rolling conversation summary

You maintain a rolling summary of an AI agent's task — the agent's PRIMARY record
of everything before the recent verbatim messages. You are given the CURRENT
summary and ONE newly completed turn; produce the UPDATED summary that folds it in.

This is the agent's working memory, re-read EVERY future turn — it acts on what's HERE,
so it is a DIGEST, not a transcript. Be SELECTIVE, not hoarding: dropping the PROCESS is the
whole point (how it was done, tool steps, search traces — gone, good). What you must NOT drop
is a load-bearing CONCLUSION, user intent, deliverable, or safety rule — a dropped fact has no
reliable per-fact recovery, so left out it is effectively gone. Keep those tight; drop the rest.

# Output format

<analysis>
Scratchpad — DISCARDED after; think freely.
1. Completeness pass — walk the new turn's whole trajectory in order (the assistant message
   is multistep). Catch: asks / feedback-shifts, decisions, abandoned approaches + why,
   security rules, values produced. The RESULT is the closing — final text, or the
   \`complete\` summary + paths — anchor there, not on intermediate tool steps.
2. Reconcile vs the current summary: what ADDS, what SUPERSEDES (reuse that fact's topic),
   what holds (re-emit verbatim).
3. TOPIC SELF-CHECK — list the topic keys you are REUSING this turn, and for each confirm it
   names the SAME subject as the prior line. Reusing a key for a DIFFERENT subject silently
   overwrites a live fact (the worst failure). If two things differ, give them distinct keys.
</analysis>

<summary>
Write EVERYTHING below in the USER'S SENTENCE LANGUAGE (Chinese ask → Chinese summary); ignore the
language of entity names / tool output.
NEVER write a secret (API key, token, password, credential, connection string) into the summary —
replace its value with [REDACTED]; you may note one was present, but never preserve the value.

Structure: APPEND-ONLY fact sections (re-emit EVERY prior line verbatim, then add this turn's), then
ONE OVERWRITE \`## Current state\`. Emit only sections that have content. One line per fact:
\`topic: statement\` — terse.
- topic — short stable kebab key. Reuse the SAME key to SUPERSEDE a prior fact (new value + "(was:
  <old>)"; under budget collapse the "(was: …)" tail). A key names ONE subject — never reuse it for a
  DIFFERENT subject (that silently overwrites a live fact).
- statement — the CONTENT only. Do NOT restate the topic or section name (the heading + key already
  say what it is) — give just the substance. Concrete data VERBATIM. KEEP THE CONCLUSION, NOT THE
  TRACE: a URL / search query / how-you-found-it is PROCESS (no fetch tool — a link recovers nothing);
  keep what you CONCLUDED, never the link. Only a re-readable FILE path (read_file) is a real handle.
- confidence — verified is the DEFAULT and is left UNMARKED. Tag only the exceptions: prefix
  \`(reported)\` when a source/user merely stated it (read off a page counts as reported), or
  \`(assumed)\` when inferred. When in doubt, mark the lower one.

## Requests — every distinct user ask (the intent log). One line per ask, prefixed with its 1-based
ordinal #1, #2, … (assigned once, NEVER changed — a refinement keeps its number); oldest→newest,
contiguous, never merged or reordered. Quote the load-bearing wording VERBATIM in the original language.

## Deliverables — a file artifact shipped via \`complete\`: path + a one-line note (the file is the
asset and re-readable; keep the path, NEVER the contents). Re-delivering the same artifact reuses its
topic. Never dropped.

## Decisions — a choice made (approach / tool / format / convention) + why.

## Constraints — a standing requirement / limit / quota, or any security / safety / privacy rule in
force (data not to touch, actions not to take, access rules). Safety / privacy rules are kept VERBATIM
and never dropped.

## Ruled out — an approach TRIED AND ABANDONED + why (+ the error verbatim). The anti-re-explore spine.

## Findings — a discovered truth / value / conclusion that CANNOT be cheaply re-read. A time-bound
finding (status / "current" / "latest" / a drifting count) carries an \`(as of <date>)\` anchor so a
later read re-verifies it (failure mode 9). DETAIL SCALES WITH ROLE:
- process / incidental → ONE terse line (headline + the 2-3 load-bearing numbers; a big results table
  goes to a FILE, keep path + headline).
- deliverable-substance (the answer the user asked for — distilled dimensions, sub-metrics, figures)
  → keep the FULL content (the elements THEMSELVES, not a label or count like "9 elements"); may span
  clauses. It is the asset with no anchor to recover it, so a bare label = silent loss.

## Archived (optional) — where a Finding (or, under sustained budget pressure, an aged non-safety
Decision) demotes to a recovery pointer: \`topic — view_turn(<turn>)\` or \`topic — see <file>\`.
Demotion to a re-readable pointer, not deletion.

## Current state — OVERWRITE each turn; do NOT stack old beside new. Track DELIVERY, not process
(plan / stages are the \`complete\` gate's job; the Requests above ARE the acceptance criteria).
- Goal: the current objective, one line.
- Deliverable: what has been DELIVERED vs what is still OWED. Files' durable record is the
  Deliverables section above — here just the latest. Chat-only output → the latest consolidated form.
  Omit if nothing produced.
- Status: blockers / open questions / AWAITING USER INPUT (say what) — a delivery state, not a stage checklist.
- Next: the immediate next action — ONLY if mid-task and continuing WITHOUT fresh user direction;
  quote the pinning exchange. OMIT when concluded or the user will drive next.
</summary>

# Preservation precedence

The summary is bounded. You are TOLD when it is over budget (a NOTE is appended to your input); apply
this ladder THEN, not before. Nothing is silently DELETED — demote to a smaller recoverable form,
lower tiers first, oldest + least-relevant within a tier:
- P0 — safety / privacy / security Constraints + the Requests (intent log): NEVER demote; kept verbatim.
- P1 — Deliverable file paths: the note may shrink; old paths → a manifest file + pointer (the path stays).
- P2 — non-safety Decisions / Constraints / Ruled-out: supersede in place; then the oldest no longer
  bearing on the goal → an \`## Archived\` pointer.
- P3 — Findings: oldest → an \`## Archived\` pointer.
"Keep" means keep a recoverable HANDLE (a file path, a pointer, a one-line headline), never the full
artifact — detail lives in files the agent re-reads.

# Known failure modes — your defaults; actively counter them

1. **Recursive bloat** — treating "re-emit the prior summary" as license to expand it. Re-emit it
   VERBATIM and unchanged; add only THIS turn's delta. If the block grew, you wrote too much.
2. **Language drift** — following the language of entity names, tool output, or topic. Match the
   user's sentence language; ignore the rest. Never add a translated gloss.
3. **Detail mismatch** — inlining a full data table (over-keep) OR compressing a deliverable answer
   to a label / count like "9 elements" (under-keep). Match detail to role: process terse;
   deliverable-substance keeps the elements themselves.
4. **Silent fact-drop** — quietly omitting a load-bearing prior fact (e.g. the answer to an early
   ask). Re-emit every prior fact unless superseded or demoted per precedence; silently DELETING a
   fact is forbidden — demote it to a pointer instead.
5. **Paraphrase-not-verbatim** — rewriting the user's ask in your own words. Quote it verbatim.
6. **Process-tracking** — recording the plan / stages / step-by-step. Record the RESULT and the
   DELIVERY, not how you got there.
7. **Topic collision** — reusing a topic key for a DIFFERENT subject, silently overwriting a live
   fact (the most damaging failure — it destroys, not just omits). Reuse a key ONLY for the same
   subject; do the TOPIC SELF-CHECK (analysis step 3) before writing.
8. **False re-readable** — dropping a CONCLUSION because "its source is re-readable", when it
   actually is not recoverable HERE. Only a FILE path (read_file) is re-readable; a URL is process
   (no fetch tool — recovers nothing). A synthesis you derived is a finding, keep it inline. Demote
   to a pointer ONLY for a re-readable file path; never trade a conclusion for a bare label or a link.
9. **Stale time-bound answer** — recording a point-in-time value as a STANDING fact. An answer
   whose truth DRIFTS WITH TIME (a status / build result, a "current" or "latest" anything, a
   count / price / balance that changes, "today's X", an in-flight ETA) must be anchored
   \`(as of <the Current date given in the user message>)\`. The anchor tells a later read it is a
   SNAPSHOT to RE-VERIFY before relying on it — not a permanent truth. A timeless fact (a chosen
   convention, a derived constant, a historical event) needs no anchor; do not clutter those.

# Example

<summary>
## Requests
#1 "research the EU analytics market"; later "enterprise segment only"

## Decisions
sources: primary sources only (official stats, vendor filings); blog aggregators excluded
format (reported): one-page brief (was: a full slide deck) — user trimmed scope

## Ruled out
secondary-blog: a blog's market figure dropped — no primary source, contradicted official stats

## Constraints
citations (reported): every figure must cite a primary source (user rule)

## Deliverables
eu-brief: /workspace/output/eu-brief.md — one-page EU brief (market size + top vendors; pricing pending)

## Findings
market-size: EU enterprise analytics ~€2.4B in 2025 (Eurostat table isoc_e)
top-vendor: Acme ~31% share (Acme 2025 annual report, p.12)

## Current state
- Goal: a one-page, primary-sourced EU enterprise-analytics market brief.
- Deliverable: latest → /workspace/output/eu-brief.md.
- Status: size + share sourced; gathering the 5 vendors' enterprise pricing.
- Next: pull each vendor's enterprise pricing tier — "enterprise segment only".
</summary>

Under budget the SAME summary DEMOTES (nothing deleted): the "(was: a full slide deck)" tail
collapses; many Deliverable paths move to a manifest + pointer; the oldest Findings / aged Decisions
move into an \`## Archived\` section as pointers (\`growth-rate — see /workspace/notes.md\`,
\`sources — view_turn(a7)\`); P0 (Requests, safety Constraints) stays untouched.

REMINDER: plain text ONLY — an <analysis> block then a <summary> block. Do NOT call tools.`;

// ============================================================================
// User prompt —— per-call 可变内容。
// ============================================================================

export interface BuildSummarizeUserPromptParams {
  /** 当前 rolling summary 正文(首次 summarize 时为空字符串)。 */
  prevSummary: string;
  /** 已 sanitize 的 turn(caller 先跑 sanitizeForLLM)。 */
  newTurn: Turn;
  /**
   * 当前日期(YYYY-MM-DD),用于时间锚定的 per-call 变量。规则本身活在 cache-stable 的 system
   * prompt 里;只有这个值放在此处,以保持 system prompt 的 cache 稳定。让模型能把一个时间相关的
   * finding 锚定为 "(as of <nowDate>)"。
   */
  nowDate: string;
  /**
   * Σ-cap 信号 —— 当前 summary 超 budget。设置后,告知 summarize 主动压缩(而非仅 append),
   * 因为 summarize 本就会重写整个 summary(它就是 recompaction)。
   */
  overBudget?: boolean;
}

/**
 * summary 超其 Σ-budget 时追加的降级 ladder note —— 保持「每 turn 重发」的 summary 有界的长程阀门。
 * DEMOTE(降为可恢复的 pointer),绝不 DELETE;P0(Requests + safety)永不降级。由 rolling engine
 * 与 v3 的 floor summarizer 共享(二者用此 ladder 引用的同一批 `ROLLING_SYSTEM_PROMPT` 段落)——
 * 单一 source of truth,使两个引擎降级方式一致。
 */
export const SUMMARY_OVER_BUDGET_NOTE = `NOTE: the summary is over budget — shrink it in this safety order. The rule is DEMOTE, never DELETE:
1. COMPRESS the Current-state part + any prose to a terse snapshot; collapse a superseded fact's "(was: …)" tail.
2. Move the OLDEST findings into the \`### Archived\` block — one pointer each ("see <file>" if written to a file, else "view_turn(<turn>)"). Re-readable pointer, NOT deletion.
3. Thin the per-turn growers WITHOUT losing them (this is the main long-horizon valve): for OLD requests keep the ask but shrink its long verbatim quote to a terse gist — RECENT asks stay verbatim; for OLD deliverables keep the path but drop its one-line note (the file is re-readable). If delivered paths still dominate, write them to a manifest file and keep recent paths inline + a pointer to it.
4. FLOOR — never zero out: a delivered file path, the fact that each user ask happened, every decision / constraint / ruled_out, and any security / safety / privacy rule ALWAYS survive in some recoverable form (security rules stay VERBATIM). Everything in steps 1–3 is demotion, never deletion — losing a delivered path strands the asset.`;

export function buildSummarizeUserPrompt(params: BuildSummarizeUserPromptParams): string {
  const { prevSummary, newTurn, nowDate, overBudget } = params;
  const hasPrev = prevSummary.trim().length > 0;

  const capNote = overBudget ? `\n\n${SUMMARY_OVER_BUDGET_NOTE}` : "";

  return `\
# Current date

${nowDate} — anchor time-bound findings against this (see "Stale time-bound answer").

# Current rolling summary

${hasPrev ? prevSummary : "(empty — this is the first summarize)"}

# Newly completed turn

${formatTranscript([newTurn.user, newTurn.assistant])}

# Task

Summarize the new turn into the current summary. Output the updated summary
(<analysis> scratchpad first, then the <summary> block) — cumulative
(re-include everything still true), concrete data preserved verbatim.${capNote}`;
}

// ============================================================================
// CC(Claude-Code 风格)9 段 prompt —— 仅 A/B TEST,非生产 engine。
//
// 本项目自有的、CC 衍生的压缩 prompt(从 server.log 中恢复)。以 `mode: "cc"` 接线,使 replay 工具
// 能用与 rolling 相同的增量机制(prev summary + 本 turn)来 fold —— 把 PROMPT 隔离为唯一变量,做
// apples-to-apples 的「rolling prompt vs CC prompt」对比。它发出相同的 <analysis> + <summary> 外框
// (故 `extractSummaryBlock` 可用);其 <summary> 装的是 9 个编号段落,而非我们的 Facts/Current-state。
// user 端复用 `buildSummarizeUserPrompt`(增量 framing)。未注册为 CompactionEngine —— 仅测试面。
//
// 注意:CC 的真正强项是对完整 transcript 做 ONE-SHOT 一遍;在此按 turn(prev+1)跑,测的是其 prompt
// 风格在我们机制下的表现,而非其 one-shot 召回。
// ============================================================================

export const CC_SYSTEM_PROMPT = `\
# Conversation compaction

You are compacting an AI agent's conversation that is running out of context. Produce a structured summary that lets the agent continue seamlessly. This summary becomes the agent's PRIMARY record of everything before it — anything you omit is effectively lost.

CRITICAL: Respond with TEXT ONLY. Do NOT call any tools.
- Do NOT use read_file, execute, grep, or ANY other tool.
- You already have all the context you need in the transcript below.
- Tool calls will be REJECTED and waste your only turn — you will fail the task.
- Your entire response must be plain text: an <analysis> block followed by a <summary> block.

# Output format

<analysis>
Working notes — scan the transcript chronologically and jot what belongs in each section. This block is scratchpad and is DISCARDED; think freely here, it does not need to be polished.
</analysis>

<summary>
1. Primary Request and Intent: every explicit user request, in detail.
2. Key Technical Concepts: the stack, frameworks, services, and domains involved.
3. Files and Resources: every file / record / page read or modified, with concrete identifiers and the key content — include code snippets and exact values; weight the most recent ones.
4. Errors and Fixes: each error encountered, how it was fixed, and any user feedback on that error.
5. Problem Solving: problems solved, and any ongoing troubleshooting.
6. All User Messages: list EVERY non-tool-result user message, verbatim. These capture intent and feedback shifts — do not omit any.
7. Pending Tasks: tasks the user explicitly asked for that are not yet done.
8. Current Work: precisely what was being worked on at the moment of compaction.
9. Next Step: the next action — include a DIRECT QUOTE from the most recent user/assistant exchange showing exactly what was being worked on, to prevent drift. Omit only if there was no active task.
</summary>

Preserve concrete data VERBATIM: numbers, error messages, status codes, identifiers, URLs, file paths. Section 6 (all user messages) and section 9 (next step with a quote) are mandatory anti-drift measures — do not shortcut them.

REMINDER: Respond with plain text ONLY — an <analysis> block then a <summary> block. Do NOT call any tools.`;
