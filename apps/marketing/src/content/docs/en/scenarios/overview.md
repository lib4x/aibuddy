---
title: Scenarios Overview
description:
  Five flagship scenarios — four HR-operator cases plus a cross-role deep-research run — that show task and team in real
  end-to-end work, from resume screening to a cited market brief
lang: en
order: 0
---

## Concepts gives the framework; this gives the cases

[Delegation Patterns](../concepts/delegation-patterns) gives the **abstract decision framework** for `task` vs `team`
(two questions, borderline rule). This section gives **five flagship cases** of that framework applied to real operator
work — the first four to an HR operator's, the fifth (deep research) to any operator weighing a decision — each walked
end-to-end through trigger, intent, tool choice, failure mode, and design lesson.

The first four scenarios cover Zapvol's current product boundary for HR operators; the fifth, deep research, is the
first cross-role case. They are also where the coordination model in
[Agent Team Architecture](../concepts/agent-team) (mailbox / idle member / dependency graph) lands in concrete work.

If you came for theory, start in [Concepts](../concepts/delegation-patterns). If you came for the product story, start
here. The two paths meet on the third read.

---

## One-line index

| #   | Scenario                                             | Tool   | Decisive property                                     |
| --- | ---------------------------------------------------- | ------ | ----------------------------------------------------- |
| 1   | [Resume screening](./resume-screening)               | `task` | Operator's attention IS the wait                      |
| 2   | [Multi-angle take-home review](./multi-angle-review) | `task` | Worker independence is itself the deliverable         |
| 3   | [Six-week sourcing](./long-range-sourcing)           | `team` | Operator session lifetime < work duration             |
| 4   | [5-person onboarding cohort](./onboarding-batch)     | `team` | Cross-stage dependencies; operator becomes supervisor |
| 5   | [Deep research brief](./deep-research)               | `team` | Deliverable is a reconciled join, not parallel memos  |

---

## Boundary: two questions

Full derivation in [Delegation Patterns](../concepts/delegation-patterns). Short version:

**Question 1: Will the operator wait on screen for the result?**

| Answer                                              | Tool   |
| --------------------------------------------------- | ------ |
| Yes — at the screen, won't leave until result lands | `task` |
| No — session lifetime shorter than the work         | `team` |

**Question 2: Do workers / stages need to coordinate?**

| Answer                                                     | Tool   |
| ---------------------------------------------------------- | ------ |
| No — independence is part of the value (or doesn't matter) | `task` |
| Yes — X done triggers Y, or members share findings         | `team` |

When the two disagree, **Question 2 wins**: coordination needs are structural and cannot be simulated in `task × N`.

---

## The borderline case

**"Draft 200 personalized opener emails for these sales leads based on their LinkedIn profiles."**

Workers independent (Q2 says task). Duration ~30 minutes — operator could wait or go to a meeting (Q1 ambiguous).

**Default to task; the operator escalates to team by saying so.**

Defaulting to team for any mid-length parallel batch fires the notification channel constantly. The channel has finite
signal-to-noise budget. Reserve it for scenarios 3 and 4, not for "I drafted some emails."

---

## How these scenarios evolve

The first four scenarios are pinned to the HR domain; deep research (scenario 5) is the first to step outside it. As
Zapvol extends to other operator roles (sales SDR, support CSM, ops), the scenario list will grow but **the two boundary
questions won't change** — the task/team divide is shape-of-work, not industry.

New scenarios drop into this section; the decision framework continues to live in
[Delegation Patterns](../concepts/delegation-patterns).
