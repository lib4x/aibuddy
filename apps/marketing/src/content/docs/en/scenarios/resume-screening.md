---
title: Scenario 1 — Resume Screening
description: 32 resumes ranked against a JD with rationale — the task tool's flagship case
lang: en
order: 1
---

## The trigger

Tuesday morning, 9:00 AM. Jonathan, recruiter at a 200-person SaaS company, opens his ATS queue: **32 new applicants
overnight** for the open Senior Backend Engineer role.

Daily standup is at 10:00. He needs to know **who's worth a 30-minute phone screen this afternoon** before he walks into
standup.

He types:

> "Screen these 32 against the JD. Rank them, top 5 with rationale."

## What Jonathan actually wants

Not just a ranked list. He wants the **rationale** — "5 years Go experience, ex-Stripe, owned the payments rate limiter
rewrite" is the kind of one-liner that lets him hit accept/reject in 30 seconds without re-reading the full resume.

He wants the answer in 3-5 minutes. He's not leaving the screen. He'll go straight from this answer to scheduling phone
screens.

## Why this is `task`

Three properties together:

1. **Workers are independent.** Each resume is evaluated against the same JD. No resume needs to know about other
   resumes. 32 parallel jobs that never talk to each other.

2. **Operator is on the latency-critical path.** Every second of wait is wasted human attention. The work must
   parallelize even if parallel were strictly more expensive than serial.

3. **The session IS the wait.** Jonathan submits, the agent works, the result lands in the same chat session. No "come
   back later." No external trigger to wake the operator.

This is what `task × N` does. Lead calls `task` 32 times in one assistant turn (AI SDK runs them concurrently), each
subagent evaluates one resume, each returns a structured assessment, Lead synthesizes the ranking, the operator sees it.

## What would fail if you used `team`

Three specific failures, none of them "would still work, just slower":

1. **Database write overhead for ceremony.** A `team` creates Team / TeamMember rows in Postgres, persists task records,
   writes member results. For 32 candidates over 4 minutes of work, that's tens to hundreds of DB writes whose only
   purpose is supporting an async lifecycle the work doesn't need.

2. **Push notification fires into an attended session.** team's value is pushing the operator when they're absent.
   Jonathan is right there. A notification arriving while he watches the screen is an interruption, not value. The
   notification channel has a finite signal-to-noise budget; spending it here debases it for the cases that need it
   (scenarios 3, 4).

3. **Indirection on a synchronous flow.** Instead of inline return, `team_status` long-poll. Same data, more
   round-trips, more failure modes (heartbeat / timeout / reconnect). Pure overhead.

"The operator might step away" is the assumption that **does not apply here**. He's right there. team's async machinery
is paying for a problem that doesn't exist.

## What this reveals about the design

**`task` is the right primitive when the operator's attention IS the wait — and only then.** The defining property is
not "few workers" or "short work" — those follow. It's: the operator has not budgeted any time for being absent.
Everything async has a cost; spend that cost only when the operator's absence is real.

---

## Related reading

- Decision framework: [Delegation Patterns](../concepts/delegation-patterns)
- Next scenario: [Multi-angle review](./multi-angle-review) — still task, but independence itself is value
