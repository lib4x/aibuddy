---
title: Delegation Patterns
description: The decision framework between task and team — two questions that decide every delegation request
lang: en
order: 1
---

## The question this doc answers

After the simplification of `team` (4-5 tools, member's `initialPrompt` IS its work), the surface API of `task`
(synchronous subagents) and `team` (asynchronous team) looks very similar:

```
task({ subagent_type, prompt })      ← Lead calls; gets result inline
team_create({ name })                ← Lead calls; gets teamId; team_member_add to spawn members later
```

So when an operator opens Zapvol and says "do this work," which one carries the request?

**The answer is in the work, not in the tool.** This doc gives the abstract framework. For what the framework looks like
in a real HR operator's day-to-day, see the [Scenarios](../scenarios/overview) section — four flagship cases walked
through trigger, intent, tool choice, and failure modes.

---

## Boundary: two questions, asked in order

### Question 1: Will the operator wait on screen for the result?

| Answer                                              | Tool   |
| --------------------------------------------------- | ------ |
| Yes — at the screen, won't leave until result lands | `task` |
| No — session lifetime shorter than the work         | `team` |

**Duration falls out as a consequence**: short work permits waiting, long work usually forbids it. But duration is a
symptom; **presence is the cause**.

### Question 2: Do workers / stages need to coordinate?

| Answer                                                     | Tool   |
| ---------------------------------------------------------- | ------ |
| No — independence is part of the value (or doesn't matter) | `task` |
| Yes — X done triggers Y, or members share findings         | `team` |

**"Many workers" alone doesn't separate the tools; "coordination" does.**

### When the two questions disagree

Usually they point the same way. When they disagree, **Question 2 wins**:

- "30 resumes screened over a week" (Q1 says team, Q2 says task) → still task. Independent parallel work doesn't justify
  team's overhead just because the operator isn't watching every second.
- "3 workers coordinating in 5 minutes" (Q1 says task, Q2 says team) → still team. Coordination needs are structural;
  you can't simulate them in `task × N`.

**The work's shape determines the tool more than the operator's calendar.**

---

## The borderline case

**"Draft 200 personalized opener emails for these sales leads based on their LinkedIn profiles."**

Workers are independent (Q2 says task). Duration is ~30 minutes — the operator could wait or go to a meeting (Q1
ambiguous).

**Default to task; the operator escalates to team by saying so.**

If the operator's response to "this will take 30 minutes" is "OK, I'll wait," task fits. If it's "OK, ping me when
done," team fits. The submission can carry that intent (a flag, a phrase, an explicit choice) — **but the default should
be task**.

**Reason:** Defaulting to team for any mid-length parallel batch fires the notification channel constantly. The channel
has finite signal-to-noise budget. Reserve it for long-duration work, not "I drafted some emails."

### Attention-fluid case

Operators sometimes start on screen and step away mid-run. The choice between task and team is fixed at submission time
today — a visible limit of the framework, since the borderline rule applies only at the submission moment.

---

## See it in concrete cases

Four HR-operator flagship cases with full trace in [Scenarios](../scenarios/overview):

| #   | Scenario                                                        | Tool   | Decisive property                                     |
| --- | --------------------------------------------------------------- | ------ | ----------------------------------------------------- |
| 1   | [Resume screening](../scenarios/resume-screening)               | `task` | Operator's attention IS the wait                      |
| 2   | [Multi-angle take-home review](../scenarios/multi-angle-review) | `task` | Worker independence is itself the deliverable         |
| 3   | [Six-week sourcing](../scenarios/long-range-sourcing)           | `team` | Operator session lifetime < work duration             |
| 4   | [5-person onboarding cohort](../scenarios/onboarding-batch)     | `team` | Cross-stage dependencies; operator becomes supervisor |

---

## Where to go from here

- [Scenarios Overview](../scenarios/overview) — index of the four cases above and what they share
- [Agent Team Architecture](./agent-team) — coordination model for what happens inside a team (primitives / state
  machine / tool surface)
- [Task Orchestration](../agent/task) — synchronous subagent dispatch, implementation depth
