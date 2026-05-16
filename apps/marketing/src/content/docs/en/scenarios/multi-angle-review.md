---
title: Scenario 2 — Multi-Angle Take-Home Review
description:
  Three independent reviewers each evaluate one take-home — a task case where independence itself is the deliverable
lang: en
order: 2
---

## The trigger

Thursday afternoon, 1:30 PM. A strong candidate has reached the final loop for that same Backend Engineer role. He
submitted his take-home: implement a rate limiter with specific semantics (sliding window, distributed, fail-open).

Jonathan has 90 minutes before the final-loop debrief at 3:00 PM. He wants three independent reads on the take-home:

- **Tech lead** — design choices, correctness, did he handle the edge cases
- **Architect** — scalability assumptions, system thinking
- **Eng manager** — code quality, problem decomposition, communication in the README

He types:

> "Have three reviewers each evaluate this take-home from their angle: tech lead, architect, eng manager. Bring back
> three independent assessments."

## What Jonathan actually wants

**Three perpendicular perspectives, not consensus.** Contradiction is the signal: if the tech lead says "elegant" and
the architect says "won't scale past 1k QPS," he's learned something specific to probe in debrief.

For this to work, the three reviewers **must not see each other's reviews before submitting**. If they talked, they'd
converge — and a converged middle opinion is worth less than three sharp independent ones.

He wants all three in hand at 2:55, lays them side by side, identifies agreement and disagreement, leads the debrief at
3:00.

## Why this is `task`

Like scenario 1: short, parallel, operator waiting. But the analysis goes deeper — there's a property of this scenario
that **actively requires** task over team:

**Worker independence is the deliverable.** Three reviewers giving independent reads is more valuable than three
reviewers coordinating. The shape of the work is "three sealed processes that produce three reads."

`task` gives exactly that: three subagent invocations, each in its own scoped sandbox, no shared state, no inter-process
communication. The independence is enforced by the architecture, not by convention.

## What would fail if you used `team`

The failure here is more interesting than scenario 1's "overhead." It's a **structural mismatch**:

1. **`team_message` is in the contract.** Even if the three reviewers don't use it, the system's affordance for
   inter-member messaging changes the shape of the work. The prompt for member 2 might mention "feel free to coordinate
   with member 1 if you find something interesting." It's now a different deliverable: three opinions filtered through
   their awareness of each other.

2. **Async delivery undermines the synthesis.** team is async-by-default. If tech lead's review arrives at 2:35,
   architect's at 2:42, eng manager's at 2:55, Jonathan has been reading them one at a time — he can't lay all three
   side by side until 2:55, and by then he's already shaped a narrative from the first two. Synthesis quality drops.

3. **The persistence is meaningless.** No one is going to look up this evaluation in three days. The work product is the
   debrief decision. team's DB records survive forever for a one-time decision.

## What this reveals about the design

**Multiple workers ≠ team.** The discriminator between task and team is not worker count. It's:

- **Independence between workers**: `task`
- **Coordination between workers**: `team`

team's `team_message` is a feature when coordination is the value (a researcher tells a writer "I found a key statistic,
use it"). It's a **liability** when independence is the value (three sealed reviewers of one artifact). Some scenarios
are easier when the architecture forbids coordination — task is one of them.

---

## Related reading

- Previous: [Resume screening](./resume-screening) — task in pure parallel form
- Next: [Six-week sourcing](./long-range-sourcing) — work duration breaks operator session lifetime, shifts to team
- Decision framework: [Delegation Patterns](../concepts/delegation-patterns)
