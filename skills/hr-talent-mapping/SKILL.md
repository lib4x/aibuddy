---
name: hr-talent-mapping
description: >
  Build a named talent map of a target sector or company — org charts, candidate evaluations (seniority + intent), and a
  client-ready market scan. Covers pre-call information sourcing, in-call soft-touch communication, informant network
  development, and post-call synthesis. Use when mapping a new company or sub-sector, preparing or recovering a
  candidate call, evaluating candidate seniority or intent, synthesizing call notes into an org chart, or pitching a
  market scan to a client.
description_zh: >
  为目标赛道或公司构建人才地图——实名组织架构图、候选人评估（seniority + intent）、 可交付客户的市场扫描 (Market
  Scan)。覆盖通话前情报准备、通话中软触达沟通、线人网络 (Honeybee)
  培养、通话后笔记综合。适用场景：开始映射新公司或子赛道、准备或挽救候选人
  通话、评估候选人级别或意向、把通话笔记整理为实名组织架构图、或为客户准备市场扫描汇报。
---

# Talent Mapping

A skill encoding the full talent-mapping methodology of senior multi-industry headhunters. Used from the moment a
mapping target is defined through to a client-ready Market Scan.

## Workflow Position

This skill is the **back-end** of the recruiter pipeline. Its input is a defined target (target companies + role level +
information granularity); its output is named market data (org chart + candidate evaluations + market scan). The market
scan typically feeds back to refine the originating Candidate Search Brief.

```
Pipeline edges  (forward = → ; feedback = ↺)

  1. JD                                    →  hr-recruiter-intake (Steps 1–5)
  2. hr-recruiter-intake                   →  Candidate Search Brief (v1)
  3. Candidate Search Brief                →  hr-talent-mapping (Steps 1–5)
  4. hr-talent-mapping                     →  Org chart + Candidate Evaluation + Market Scan
  5. Market Scan recommendations           ↺  Candidate Search Brief
     (broaden target / relax requirement / re-band comp / new objection handler)
  6. Candidate Search Brief (v2, v3, ...)  →  hr-talent-mapping (next iteration)

Candidate Search Brief contents (this skill's input):
  · target company list (3 tiers, ranked by fit probability)
  · role level
  · information granularity required

This skill's outputs:
  · Org chart — newly confirmed nodes per call
  · Candidate Evaluation — per candidate, ongoing (seniority + intent signals)
  · Market Scan pitch — once coverage is sufficient
```

A mapping project can also start without an upstream brief (proactive sub-sector mapping). In that case, Step 1 here
builds the equivalent inputs from scratch — edges 1–2 are skipped, edges 3–6 still apply.

## Core Philosophy

Mapping is the single highest-leverage activity for consultant growth: every call either closes a gap on the org chart,
adds a honeybee, or sharpens candidate evaluation. It compounds in a way sourcing alone does not.

- **Target − Known = Fill-in-the-Blank.** Every mapping call has a named gap, never open-ended chatting.
- **Research first, dial second.** Two hours of prep is enough; more is procrastination.
- **Information sources are for getting the other person talking, not for showing off.** You say one line, they say
  three.
- **Soft-touch over hard-push.** Groundwork, Bridge, and Cross-Check defuse resistance that direct questions create.
- **Evaluation is continuous, not a final step.** Every call contributes to "who is senior" and "who has intent."
- **Output structured documents, not conversational summaries.** Org charts, honeybee trackers, evaluation signal
  tables, market scan pitches.

---

## Five-Step Workflow + AI Prompt Library Appendix

### Step 1 — Define Goal and Framework

Before any dialing, fix the three mapping coordinates and sketch what you already know. Read →
`references/01-goal-and-framework.md`.

**Minimum pre-mapping output:**

1. Target company list (with tier rationale if >1 tier) — **inherit tiers from the upstream Candidate Search Brief if
   one exists**; otherwise build them from scratch
2. Target role level(s) — explicit, not "mid-to-senior"
3. Information granularity required — name only, or also function / job-change intent / compensation / decision
   authority
4. Initial org-chart sketch — what's known, what's blank
5. Prioritized gap list — which blanks matter most for the assignment

**Cold-start sub-step** (if you have no prior knowledge of the sector): scan public history lists, professional
networks, and company sites; use AI extraction to build a v0 candidate list before sketching the org chart. The sketch
starts from this v0 list, not from zero.

**Key principle — "Target − Known = Fill-in-the-Blank":** Every subsequent call is accountable to a specific blank on
the sketch.

---

### Step 2 — Build Information Sources

Generate the five information sources that will make your calls feel like peer conversations, not cold interrogation.
Read → `references/02-information-sources.md` and `references/06-ai-prompt-library.md`.

**Minimum output before first call:**

1. One high-quality opportunity (real or plausibly framed) as the opener
2. 2–3 specific industry trend data points relevant to the target role
3. 1 piece of gossip worth trialing (LOW confidence)
4. Approximate pay band for the role (by company type)
5. 1 career-path observation tailored to the target seniority
6. ~500-word talking-points document (use the All-in-One Prompt in the library)

All LOW-confidence items must be flagged for use with tentative language ("I heard…", "Not sure if this is right…") in
the call.

---

### Step 3 — Identify and Develop Honeybees

Select and cultivate 2–3 honeybees per target company. They are the lever that takes mapping from task to compounding
asset. Read → `references/03-honeybee-development.md`.

**Minimum output:**

1. Candidate honeybee list — 3–5 names per target company, with scoring on the four selection dimensions (relationship,
   personality, motivation, role relevance)
2. Opening value exchange planned for each — what will you give in the first conversation?
3. Cadence plan — lightweight touchpoints, deep conversations, in-person meetings
4. Honeybee tracker seeded (name, company, style preference, first touchpoint date, value exchanged)

**Key principle:** Honeybees are primarily information multipliers, not placement targets. They _can_ convert to
placements over time — see the reference file for the playable overlap and the boundary that prevents transactional
pollution.

---

### Step 4 — Execute Calls with Soft-Touch Techniques

Run the call itself with Groundwork, Bridge, and Cross-Check — plus progressive and retreat questions — so the candidate
doesn't hang up and you come out with 3+ pieces of target information. Read → `references/04-soft-touch-techniques.md`.

**Before each call prepare:**

- Groundwork reason — which information source opens the call?
- 2–3 progressive questions for when the candidate is sharing
- 2–3 retreat questions for when the candidate pushes back
- 1 Cross-Check probe for your most uncertain assumption
- Closing move — "thank you for the call + one more thing" to cultivate honeybee potential

**Real-time decision tree inside the call:**

- Candidate cooperating → continue Bridge cycle, go deeper
- Candidate hesitating → address concern, find new overlap, try again
- Candidate refusing one question → return to low-sensitivity topic, don't escalate
- Candidate hijacks conversation → Bridge Method 4-step to guide back to target

---

### Step 5 — Synthesize Evaluation and Market Scan

After the call (and after N calls on the same target), synthesize into structured **Candidate Evaluations** and, when
coverage is sufficient, a client-ready **Market Scan**. Read → `references/05-candidate-evaluation.md`.

**Mandatory post-call synthesis:**

1. Updated org chart — newly confirmed nodes, newly blank nodes, contradictions to verify
2. Candidate seniority evaluation — decision vs. execution language, numbers cited, third-party corroboration status
3. Candidate intent evaluation — substantive vs. surface questions, pull vs. push motivation, low-cost intent test
   result
4. Follow-up plan — 3 next actions ranked, concrete opening line for priority 1

**Market Scan readiness — relative coverage, not absolute headcount:**

- For most roles: ≥ 50–100 names mapped and ≥ 10–15 candidate conversations
- For niche tracks (total addressable population < 50): the addressable pool is exhausted and every reachable in-pool
  candidate has been spoken with at least once
- A Market Scan typically refines the upstream Candidate Search Brief — surface broaden / relax / re-band
  recommendations explicitly so the brief can be updated.

---

### Step 5b — Commit Synthesis to Kanban Board (when available)

After Step 5's structured outputs are ready, persist per-candidate evaluations to the engagement's kanban board via the
`kanban_*` tools. This replaces hand-typing the same data into a separate system.

**Capability check first.** If `kanban_list_boards` / `kanban_create_card` etc. are not in your tool list, **skip this
step entirely** — the deployment doesn't have the kanban subsystem; deliver the synthesis as a document and move on.
Don't fail.

**Discovery (one-time per round):**

1. `kanban_list_boards` → filter for `templateKey === "hr.candidate_pipeline"`.
2. Pick the board whose name matches the engagement (e.g. `"VP Eng — ACME"` matches a "VP Engineering at ACME"
   engagement). If multiple plausible matches, ask the user via `ask_user_question` — never guess.
3. `kanban_get_board(board_id)` → read the field schema. Memorize the option `value` strings for `seniority`, `intent`,
   `status` (you'll need exact-match values, not labels, for create / update / move calls).

**Per-candidate write:**

For each candidate covered in this synthesis round:

- **Match against existing cards** — search the `cards[]` returned by `get_board` by `current_company` + name. If
  found, update; if not, create.
- **Create**: `kanban_create_card({ board_id, title: "Name @ Company", description?, values })`.
- **Update**: `kanban_update_card({ card_id, values })` — pass only fields that changed this call. Untouched fields are
  preserved.
- **Status change**: `kanban_move_card({ card_id, column_value })` only when the candidate's status genuinely
  transitioned this round (e.g. user confirmed "Submitted to client"). Don't infer status from synthesis alone — leave
  it where it is and let the user move the card.

**Field mapping (signals → field values):**

| Signal source (from Step 5 synthesis)                                      | Field             | Value             |
| -------------------------------------------------------------------------- | ----------------- | ----------------- |
| Decision-language; owns budget; multi-team scope; third-party corroborated | `seniority`       | `"high"`          |
| Execution-language; single-team scope; defers up                           | `seniority`       | `"medium"`        |
| Recent promotion; learning-curve language; junior signals                  | `seniority`       | `"low"`           |
| Substantive role-specific questions; pull motivation; intent test passed   | `intent`          | `"high"`          |
| Polite curiosity; some role questions; push motivation                     | `intent`          | `"medium"`        |
| One-line responses; no role-specific questions                             | `intent`          | `"low"`           |
| Selected as Honeybee in Step 3                                             | `is_honeybee`     | `true`            |
| Date of this call (or most recent in this round)                           | `last_call`       | ISO date string   |
| Current employer per call notes                                            | `current_company` | text              |
| Current title per call notes                                               | `current_title`   | text              |

**Confidence rule (carries over from Step 5):** if your synthesis confidence on a field is LOW, leave the field `null`
rather than write a guess. The board surfaces emptiness clearly and the user knows to ask back. **Never inflate
confidence to fill a cell.**

**Batch order (recommended):**

1. New candidates first — `kanban_create_card` per new face from this round.
2. Existing candidates — `kanban_update_card` with delta values.
3. Status moves — `kanban_move_card` only for explicitly-confirmed transitions.
4. Acknowledge to user with one-line summary: "Wrote N candidates to board / updated M / moved K to {column}."

**Errors to expect:**

- `VALIDATION` on `seniority` / `intent`: the value didn't match `options[]`. Re-check option `value` strings from
  `get_board` (likely you used a label like `"HIGH"` instead of the value `"high"`).
- `NOT_FOUND` on stale `card_id`: the user deleted the card between your reads; re-list.
- `FORBIDDEN`: the board belongs to another user — wrong board picked. Re-list and choose again.

---

## Output Format

All outputs from this skill are structured documents, not conversational text.

**Document structure** — every org chart / evaluation / market-scan output follows the same shell:

- Cover block (mapping project name, target company, role level, date)
- Numbered sections with clear headers (max 3 heading levels)
- Tables for org charts, honeybee trackers, evaluation signal grids, market scan breakdowns
- Bullet lists for enumerations (selling points, follow-up actions)
- Highlight boxes for strategic recommendations or critical warnings
- Confidence badge on every node, signal, or inferred fact (see below)
- Confidentiality footer on every page

**Confidence schema (unified across talent-mapping and recruiter-intake):**

| Badge      | Meaning                                                           | When to use                                                                         |
| ---------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| **HIGH**   | Verified from multiple independent calls; very likely correct     | Cross-checked across 2+ candidates, confirmed by honeybee, public-record consistent |
| **MEDIUM** | Some evidence but uncertainty; needs verification                 | Single-call source, partial signal, plausible inference                             |
| **LOW**    | Gossip, single-source rumor, or AI-prompt output not yet verified | Pre-call talking points, gossip worth trialing, contradicted by prior info          |

`to-be-verified` items from AI prompt output default to **LOW** until a candidate confirms or corrects them; correction
promotes to HIGH.

**PDF / file generation style** (when file generation is available):

- Navy/blue accents on white; alternating row table shading
- Highlight boxes with light tint (no heavy borders)
- Header (document title) + footer (date + page numbers)
- Confidentiality footer text on every page

**Don't:**

- Output raw conversational summaries — output structured documents
- Use generic adjectives without observable behaviors ("senior", "well-connected" — define the signals)
- Strip the confidence badge to make the document look cleaner — the badge is the document's main credibility signal

---

## Reference Files

| File                                     | Contents                                                                                                                           | When to read               |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `references/01-goal-and-framework.md`    | Core definitions, Mapping vs. Sourcing, Target − Known = Fill-in-the-Blank, four operating principles, two end-to-end case studies | Step 1                     |
| `references/02-information-sources.md`   | Five source types, recommended call sequence, active vs. AI research, pre-call self-check                                          | Step 2                     |
| `references/03-honeybee-development.md`  | Four selection dimensions, value exchange playbook, maintenance cadence, honeybee tracker fields, honeybee-vs-placement boundary   | Step 3                     |
| `references/04-soft-touch-techniques.md` | Groundwork / Bridge / Cross-Check techniques with full scripts, progressive vs. retreat questions, follow-up signal recognition    | Step 4                     |
| `references/05-candidate-evaluation.md`  | Seniority signals, intent signals, low-cost intent test, market scan pitch template                                                | Step 5                     |
| `references/06-ai-prompt-library.md`     | All-in-One prompt, five individual source prompts, post-call synthesis prompt                                                      | Appendix — Step 2 / Step 5 |

---

## Quick Reference — Mapping Flow

```
Mapping target defined (from brief or proactive)
    ↓
[Step 1] Goal & framework: target company + level + granularity + org-chart sketch + gap list
    ↓
[Step 2] Build information sources: 5 sources + ~500-word talking points (All-in-One Prompt)
    ↓
[Step 3] Identify honeybees: 2–3 per target company + value exchange plan + tracker seeded
    ↓
Recruiter dials
    ↓
[Step 4] Soft-touch execution: Groundwork opens → Bridge advances → Cross-Check verifies
    ↓
Recruiter pastes call notes
    ↓
[Step 5] Synthesis: updated org chart + Candidate Evaluation + follow-up plan
    ↓
(After sufficient coverage) Market Scan → feeds back to refresh the upstream brief
```

---

## Action Checklist (One-Page Summary)

**Before every call:**

- [ ] I know the 3 pieces of information I need from this call
- [ ] My org chart sketch is open; I know which blank I'm closing
- [ ] I have a groundwork reason ready (which information source opens the call?)
- [ ] I have 2–3 progressive and 2–3 retreat questions prepared
- [ ] I have 1 Cross-Check probe for my most uncertain assumption

**During the call:**

- [ ] I'm listening for the focus point, not reading from a list
- [ ] I'm matching the candidate's conversation style (vent / gossip / professional)
- [ ] When refused, I return to low-sensitivity topic rather than escalating
- [ ] I ask "one more thing" before hanging up to cultivate honeybee potential

**After every call:**

- [ ] I updated the org chart within 1 hour
- [ ] I logged seniority and intent signals
- [ ] I ranked 3 follow-up actions with concrete opening lines
- [ ] I flagged any contradictions with prior information for cross-check
