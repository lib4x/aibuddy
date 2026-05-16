---
title: Scenario 4 — 5-person Onboarding Cohort
description:
  5 hires × 6 stages × 4 weeks — team's dependency-graph flagship where operator shifts from executor to supervisor
lang: en
order: 4
---

## The trigger

Friday, 5:00 PM, before a long weekend. Five new hires start Monday:

- 2 in engineering (one frontend, one platform)
- 2 in product (PMs)
- 1 in support

Each hire has roughly six onboarding stages:

| Stage                                           | Owner          | Depends on         |
| ----------------------------------------------- | -------------- | ------------------ |
| 1. Paperwork (offer letter, I-9, benefits)      | HR + candidate | —                  |
| 2. IT setup (laptop ship, account provisioning) | IT             | paperwork complete |
| 3. Workspace (desk, badge, parking)             | Facilities     | offer signed       |
| 4. Manager intro meeting                        | Hire's manager | day 1              |
| 5. Role-specific training (LMS modules)         | LMS            | IT accounts active |
| 6. 30-day check-in                              | Jonathan       | calendar           |

Across 5 hires: 30 tracked items, four weeks. Some are sequential per-hire; others are parallel across hires. Jonathan
is HR coordinator; he has 30 other things going on this month.

He types:

> "Set up onboarding for these 5 hires starting Monday. Track each through the six stages. Tell me only when something
> is blocked or a milestone is reached. Otherwise, you don't need to talk to me."

## What Jonathan actually wants

Set the pipelines up once on Friday, then **trust the system to run them.** Each hire's flow proceeds independently —
fast on some, slow on others depending on candidate response times, IT shipping schedules, manager availability.

Alerts ONLY on:

- Blockers (paperwork unsigned after 3 days)
- Milestones (30-day check-in due tomorrow)
- Anomalies (training assigned but not started in week 1)

Silence otherwise. He has 30 other things; he does not want a "FYI hire #3's laptop shipped" ping that adds nothing.

## Why this is `team`

The combination from scenario 3 plus **one more property** that's actually the dominant one here:

**Cross-stage dependencies.** Stage 5 (training) requires stage 2 (IT accounts active) to be done first. The system must
know this, hold stage 5 until stage 2 reports done, then automatically advance stage 5 — without Jonathan's involvement.

team's coordinator has exactly this shape: tasks declare their dependencies, status state machine progresses pending →
blocked → claimable → in_progress → completed, downstream tasks auto-unblock as their prereqs complete.

Multiply by 5 hires and you have 30 tasks with a dependency graph spanning weeks. team is not optional here — **it's the
only primitive that models this shape**.

## What would fail if you used `task × N`

1. **Sync model is impossible.** As in scenario 3 — four weeks of blocking chat session is absurd.

2. **No cross-task dependency model.** task is "run this and return." You can chain by waiting for one return and firing
   the next, but the chaining lives in **the operator's** flow, not the system. Jonathan has to notice "IT account
   provisioned for hire #2" and then manually call task to assign training. He's the coordinator.

3. **No threshold-based push.** task either succeeds or fails. There's no "this task is taking longer than expected,
   alert the operator" mechanism. Jonathan has no way to express "tell me at hour 72 if paperwork still isn't signed."

4. **Per-hire stage tracking lives in the operator's head.** With 5 hires × 6 stages = 30 items, Jonathan is mentally
   tracking a state machine. **That's what coordination systems are FOR.**

## What this reveals about the design

**team's distinguishing contribution is process orchestration, not parallel execution.** Scenario 3 looked like team
because of duration and push. Scenario 4 looks like team because of **inter-stage dependencies**.

The operator's role shifts from **executor** (task: I'll wait while you work) to **supervisor** (team: I oversee a
process; I intervene only on exceptions). When the value of the system is in coordination — when X done triggers Y —
task is structurally inadequate. team's coordinator was designed exactly for this shape.

---

## Related reading

- Previous: [Six-week sourcing](./long-range-sourcing) — also team but driven by duration + push, not dependency graph
- Decision framework: [Delegation Patterns](../concepts/delegation-patterns)
- Coordination model: [Agent Team Architecture](../concepts/agent-team) — dependency auto-promotion, SLA triggers in
  concrete terms
