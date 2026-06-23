---
title: Scenario 5 — Deep Research Brief
description:
  A go/no-go market brief built by a lead and three parallel researchers — the cross-role case where the deliverable is a
  reconciled join, not parallel independent memos
lang: en
order: 5
---

## The trigger

Tuesday, 9:00 AM. Jonathan is weighing whether to launch in the EU. He needs a defensible brief by end of day — not a
gut call, a go/no-go his exec team can challenge line by line.

He types:

> "Should we enter the EU market? Research market size, the main competitors, and regulatory risk. Give me a single
> go/no-go with a confidence level — and cite every claim."

This is the run the homepage [Showcase](/#showcase) steps through phase by phase. This page is the why behind it.

## What Jonathan actually wants

One brief that reconciles three angles into a decision:

- Market size (TAM / SAM) with demand signals, via `tavily_search`.
- Competitor teardown — who, funding, pricing — via `exa_company_search`.
- Regulatory risk — GDPR, VAT, data residency — via `tavily_search`.
- A single go/no-go verdict plus a confidence level.
- Every claim traceable to a source he can open.
- Done in minutes of wall-time, not a week of desk research.

The agent loads the `market-research` skill (see [Load Skill](../agent/load-skill)), decomposes the question into three
research angles plus a synthesis step, and runs them as a team.

## Why this is `team`

It looks parallel — three angles, run at once — so it reads like `task`. It lands on `team` because of Question 2:

1. **Synthesis is a join, not a concat.** The verdict depends on all three angles _together_. A regulatory limit shrinks
   the serviceable market; a dominant incumbent flips the recommendation. You cannot write the brief until every angle
   reports, and the angles reshape each other mid-flight — `risk-analyst` finds a GDPR data-residency requirement and
   `team_message`s `market-sizer`, who re-scopes the addressable segment. That cross-feed is coordination; the fan-in is
   the dependency graph.

2. **Breadth exceeds one context window.** Each researcher keeps its own context for its angle — dozens of sources, raw
   search dumps. The lead reads their _distilled_ findings, not the raw pages. One agent doing all three would spend its
   window on raw search results, and compaction would shred the detail the citations depend on.

## What would fail if you used `task × N`

Not "slower" — structurally wrong:

1. **No cross-feed.** Three independent tasks can't message each other. `market-sizer` would size a market the
   regulatory angle already ruled out, and nobody would catch it until the operator read all three by hand.

2. **No join.** `task × 3` returns three disconnected memos. The reconciliation — the part the operator actually wanted
   automated — falls back on him. The deliverable was never "three memos"; it was "one verdict."

3. **One big `task` blows the context.** Folding all three angles into a single agent means raw search dumps fill the
   window; compaction fires and the exact figures and URLs the citations rest on get summarized away. A brief whose
   sources can't be reopened is not defensible.

## What this reveals about the design

`team` is the primitive when the deliverable is a **join over interdependent parallel work** — not when work is merely
parallel.

This is the sharpest contrast in the whole section. [Multi-angle review](./multi-angle-review) is `task` precisely
because the angles are independent and that independence _is_ the value — you want three reviewers who never talked to
each other. Deep research inverts it: the angles _must_ reconcile, and the reconciliation is the deliverable. Same
"several workers, several angles" shape on the surface; opposite answer to Question 2.

If you can't name the join, you don't need `team`. Here the join has a name — the go/no-go verdict — and it depends on
every angle. That's the tell.

---

## Related reading

- Contrast: [Multi-angle review](./multi-angle-review) — parallel but independent, so it stays `task`
- Framework: [Delegation Patterns](../concepts/delegation-patterns) — the two questions, and why Question 2 wins
- Coordination model: [Agent Team Architecture](../concepts/agent-team) — mailbox, idle members, dependency graph
- See it run: the homepage [Showcase](/#showcase) walks this exact run phase by phase
- Skill used: [Load Skill](../agent/load-skill) — the `market-research` skill and its tools
