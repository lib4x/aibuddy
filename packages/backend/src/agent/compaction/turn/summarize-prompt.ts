/**
 * Incremental rolling summarization prompt — system (constitution) + user (per-call data).
 *
 * Framed INCREMENTALLY: given the CURRENT rolling summary + ONE new completed turn,
 * produce the UPDATED summary. Incremental (not re-summarize-from-raw) keeps the input
 * bounded — a small prior summary + one turn — so it never overflows the compaction
 * model's context window as history grows.
 *
 * The summary has TWO parts that merge by opposite rules — the union/consolidation split:
 *   - APPEND-ONLY fact sections, FLAT like CC (## Requests / Deliverables / Decisions / Constraints /
 *     Ruled out / Findings / Archived) — one line per fact `topic (confidence): statement`,
 *     reconciled-not-deleted: a reversal reuses the topic with "(was: …)". `deliverable` (a file
 *     shipped via `complete`) is the PRIMARY ASSET — its path is never dropped.
 *     (Segmented keeps the structured 4-field `category | topic | confidence | statement` `<facts>`
 *     block instead, because it CODE-merges; rolling's sections are LLM-maintained text, so they
 *     read flatter. Same six kinds, different surface.)
 *   - Current state (goal / deliverable / status / next) — overwritten each turn.
 * Bounded-growth pressure applies to the Current-state part only.
 *
 * Asset-centric correctness: the durable thing to protect is NOT the process (intermediate
 * findings / tool steps are disposable — re-read the delivered file for detail), but the
 * delivered-file handles + user intent + standing constraints. The Facts split encodes that.
 *
 * The split is enforced HERE by the LLM fold (it re-emits + reconciles each turn — the bet
 * is that a capable model keeps terse verbatim lines faithful), vs segmented, which enforces
 * it with a deterministic code merge. The structured fact lines are the drift-resistance
 * (terse + verbatim + topic-keyed re-emit far more faithfully than prose).
 *
 * Prompt design (`feedback_prompt_design`): system = constitution (cache-stable);
 * user = per-call variable (current summary + new turn).
 */

import type { Turn } from "../types";
import { formatTranscript } from "../utils/transcript";

// ============================================================================
// System prompt — stable across summarizes, cache-friendly.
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
// User prompt — per-call variable content.
// ============================================================================

export interface BuildSummarizeUserPromptParams {
  /** The current rolling summary narrative (empty string on the first summarize). */
  prevSummary: string;
  /** Already-sanitized turn (caller runs sanitizeForLLM first). */
  newTurn: Turn;
  /**
   * Current date (YYYY-MM-DD), the per-call variable for temporal anchoring. The RULE lives
   * in the cache-stable system prompt; only this value belongs here so the system prompt stays
   * cache-stable. Lets the model anchor a time-bound finding "(as of <nowDate>)".
   */
  nowDate: string;
  /**
   * Σ-cap signal — the current summary is over budget. When set, the summarization is
   * told to actively compress it down (not just append), since the summarization rewrites
   * the whole summary anyway (it IS the recompaction).
   */
  overBudget?: boolean;
}

/**
 * The demotion-ladder note appended when the summary is over its Σ-budget — the long-horizon valve
 * that keeps the re-emitted-every-turn summary bounded. DEMOTE (to a recoverable pointer), never
 * DELETE; P0 (Requests + safety) never demotes. Shared by BOTH the rolling engine and v3's floor
 * summarizer (they use the SAME `ROLLING_SYSTEM_PROMPT` sections this ladder references) — one source
 * of truth so the two engines demote identically.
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
// Segmented (V2) prompt — summarize ONE turn on its own (NOT cumulative). Used by
// the segmented compaction engine so its A/B measures a focused single-turn
// summarizer, not the rolling cumulative prompt run with an empty prior.
// ============================================================================

export const SEGMENTED_SYSTEM_PROMPT = `\
# Single-turn outcome + facts

You summarize ONE completed turn of an AI agent's task into TWO artifacts with DIFFERENT
lifetimes — this split is the whole point, so place each piece by where it must live:

- <summary> — this turn's NARRATIVE (Request / Outcome / Status). Kept verbatim only
  while this turn is recent; once it ages out it collapses to a one-line index. It carries
  THIS-TURN color, not long-lived facts.
- <facts> — the DURABLE facts this turn established. Code-merged across ALL turns and
  never dropped. Anything that must outlive this turn goes HERE.

ALLOCATION RULE: durable cross-turn knowledge → <facts>; this-turn story → <summary>.
Each <facts> line is read out of order and merged across turns, so it must be
self-contained. Anything you drop is recoverable only via a costly view_turn fallback.

CRITICAL: Respond with TEXT ONLY. Do NOT call any tools. Your entire response is an
<analysis> block, then a <summary> block, then a <facts> block.

# Output format

<analysis>
Scratchpad — separate the turn's RESULT from its PROCESS, and the durable cross-turn
facts from the turn-local narrative. DISCARDED after.
</analysis>

<summary>
Write the prose below in the USER'S SENTENCE LANGUAGE (Chinese ask → Chinese summary); ignore the
language of entity names / tool output. Never translate or switch to English.
- Request: the user's ask this turn, terse — and if it CORRECTS or SHIFTS an earlier
  direction, say so. Quote the load-bearing wording verbatim (the exact ask, or a
  correction like "actually do it differently"); otherwise capture the intent.
- Outcome: how the turn ended —
  - Delivered via \`complete\` (files are the deliverable): base it on the turn's own
    delivery summary + list the artifact PATHS. The files are canonical and re-readable —
    paths + a one-line note each, NEVER their contents.
  - Ended in plain text (a direct answer, a question to the user, an interim step): the
    gist — what was answered / asked / changed.
  Include any external action taken (email/message sent, resource created / deleted,
  payment, external write) with its target/id. Concrete values / ids / errors VERBATIM.
  This is the STORY — durable cross-turn facts (decisions / constraints / ruled-out /
  findings) go in <facts>, not here; not repeating an irreversible action is the tool
  guardrails' job.
- Status: where THIS turn leaves the task + the immediate NEXT action — delivered & done,
  mid-task (name the next action; quote the most recent exchange if it pins it), or
  AWAITING USER INPUT (say what was asked). A per-turn view, but it is the agent's de-facto
  current state at read (the most-recent turn's Status is read first) — so on a long task
  it is the primary anti-drift "where are we / what next" pointer. Omit only if nothing is
  in flight.
Omit a line that does not apply. Terse bullets, no prose padding.
</summary>

<facts>
Durable facts this turn established — ONE per line, EXACTLY four pipe fields:
\`category | topic | confidence | statement\`

This block holds what the agent KNOWS — not what it DID (actions on the world belong in
<summary>'s Outcome, not here). category — pick by this decision order (first match wins):
  ruled_out   — an approach was TRIED and ABANDONED. Include WHY + the error / reason verbatim.
  decision    — the agent CHOSE one option over alternatives (approach / tool / format /
                convention) that later turns must honor. "We picked X."
  constraint  — a hard requirement or limit now in force, NOT chosen by us (a user rule or
                preference, an account / quota / rate limit, a security / safety / privacy
                rule). "It MUST / CANNOT."
  finding     — a discovered truth or entity that CANNOT be cheaply re-read: a value
                produced by running something, a user-stated number, an external id, a
                record looked up. NOT the re-readable contents of a file / page / source.
                If the value DRIFTS WITH TIME (status / "current" / "latest" / a count /
                price), anchor it "(as of <date>)" — see TIME-BOUND ANSWERS in Rules.

topic — SHORT stable kebab-case key for the subject (auth-strategy, welcome-email,
  send-rate). **If an "Existing topics" list is given below, and your fact is about a
  subject already there, REUSE that exact key** — that is how supersession/dedup works
  downstream. Only coin a new key for a genuinely new subject; pick the obvious canonical
  noun.
confidence — one criterion: verified = you DIRECTLY observed it (ran it, read the value,
  saw it succeed); assumed = you inferred it; reported = the user or a source stated it.
  When in doubt, pick the LOWER confidence — downgrade, never upgrade.
statement — terse, SELF-CONTAINED (name the subject; no "it"/"the above" — lines are
  read out of order, merged across turns). Concrete data (paths / IDs / hashes / errors /
  endpoints / numbers) VERBATIM.

Emit a line ONLY if it will matter to a LATER turn. If it only matters this turn, leave
it in <summary>, not <facts>. If the turn established no durable fact, output an empty
<facts></facts>.

# Example

Turn: the agent finishes an EU-market research brief — gathering primary-source figures,
dropping an unverifiable source — then delivers it via \`complete\` and emails it to the board.

<summary>
- Request: compile a one-page EU enterprise-market brief and send it to the board.
- Outcome: delivered via complete — "EU enterprise analytics brief: ~€2.4B market, top-5
  vendors, pricing bands, all primary-sourced". Artifact: /workspace/output/eu-market-brief.md.
  Emailed it to board@acme.test.
- Status: delivered and sent; task complete unless the user wants changes.
</summary>

<facts>
ruled_out | secondary-blog | verified | a blog's market figure dropped — no primary source, contradicted official stats
decision | sources | verified | primary sources only (official stats, vendor filings), not blog aggregators
constraint | citations | reported | every figure must cite a primary source (user rule)
finding | market-size | verified | EU enterprise analytics ~€2.4B in 2025 (Eurostat table isoc_e)
finding | top-vendor | verified | Acme ~31% share (Acme 2025 annual report, p.12)
</facts>

(Emailing the brief is an external action — it lives in the Outcome above, not in <facts>.)

# Rules

- KEEP THE RESULT, DROP THE PROCESS: conclusions + concrete data, not step-by-step
  reasoning, tool-call thrash, or routine acknowledgments.
- ruled_out: never omit a failed approach + its verbatim error.
- fact admission gate: only what CANNOT be cheaply re-fetched. File contents are
  re-readable — keep load-bearing values, not the file.
- NEVER write a secret (API key, token, password, credential, connection string) into
  <summary> or <facts> — replace its value with [REDACTED]; you may note one was present,
  but never preserve the value.
- TIME-BOUND ANSWERS: a finding that is a point-in-time snapshot — a status / build result,
  a "current" or "latest" value, a drifting count / price / balance, "today's X", an
  in-flight ETA — must be anchored "(as of <the Current date given in the user message>)" in
  its statement, so a later turn treats it as RE-VERIFY-on-read, not a standing truth. A
  timeless fact (a chosen convention, a derived constant, a past event) needs no anchor.
- Stay in the format: four \`|\` fields per line, nothing else (no tables, no prose,
  no nested bullets). Concrete data VERBATIM everywhere.
- READ TO ALIGN, WRITE ONLY THIS TURN: use the "Existing topics" list (if given) to reuse
  keys for subjects already tracked — but emit ONLY this turn's new lines. NEVER restate
  or rewrite an existing entry, and don't invent cross-turn narrative; entries are merged
  across turns deterministically in code.

REMINDER: plain text ONLY — <analysis>, then <summary>, then <facts>. Do NOT call tools.`;

/**
 * @param nowDate  current date (YYYY-MM-DD) — the per-call temporal-anchor value (the RULE
 *   lives in the cache-stable system prompt). Lets the model write "(as of <nowDate>)" on a
 *   time-bound finding.
 * @param existingTopics  read-only `category:topic` keys already in the facts store
 *   (merged from prior committed turns). Fed back so the model REUSES keys for known
 *   subjects instead of guessing — drift-free (read to align, never rewrite). Empty on
 *   the first turn / when none committed yet.
 */
export function buildSegmentedUserPrompt(newTurn: Turn, nowDate: string, existingTopics: string[] = []): string {
  const topicsBlock =
    existingTopics.length > 0
      ? `# Existing topics (reuse the SAME key when this turn touches the same subject)

${existingTopics.join(", ")}

`
      : "";
  return `\
# Current date

${nowDate} — anchor time-bound findings against this (see "TIME-BOUND ANSWERS").

${topicsBlock}# Completed turn

${formatTranscript([newTurn.user, newTurn.assistant])}

# Task

Summarize THIS turn (<analysis> scratchpad, then <summary>, then <facts>) — the
narrative outcome in <summary>; durable knowledge (decisions, constraints, ruled-out,
findings) in <facts>, reusing existing topic keys where they apply. Concrete data
verbatim, process dropped.`;
}

// ============================================================================
// CC (Claude-Code-style) 9-section prompt — A/B TEST ONLY, not a production engine.
//
// The project's own CC-derived compaction prompt (recovered from server.log). Wired as
// `mode: "cc"` so the replay tool can fold with it on the SAME incremental mechanism
// (prev summary + this turn) as rolling — isolating the PROMPT as the only variable for an
// apples-to-apples "rolling prompt vs CC prompt" comparison. It emits the same
// <analysis> + <summary> envelope (so `extractSummaryBlock` works); the <summary> holds the
// 9 numbered sections instead of our Facts/Current-state. It reuses `buildSummarizeUserPrompt`
// for the user side (incremental framing). NOT registered as a CompactionEngine — test surface only.
//
// Caveat: CC's real strength is a ONE-SHOT pass over the full transcript; running it here
// per-turn (prev+1) tests its prompt STYLE under our mechanism, not its one-shot recall.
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
