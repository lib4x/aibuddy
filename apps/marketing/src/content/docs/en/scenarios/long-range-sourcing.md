---
title: Scenario 3 — Multi-req Long-term Sourcing
description:
  Six weeks of continuous sourcing across three open reqs — team's flagship case where operator session lifetime is
  shorter than the work
lang: en
order: 3
---

## The trigger

Friday, 4:00 PM. Jonathan looks at his three open engineering reqs:

- Senior Backend Engineer (open 2 weeks, no acceptable candidate yet)
- Senior Frontend Engineer (open 3 weeks)
- Platform Engineer (open 1 week)

Target close: 6 weeks each. Doing it manually means roughly 5 hours/day across sourcing, outreach, qualifying. He has
six other major projects this quarter — he does not have 25 hours a week to spend on sourcing.

He types:

> "Run sourcing for these three roles on LinkedIn for the next six weeks. Pre-qualify candidates against each JD. Only
> surface candidates above 75% match — and only after a successful initial outreach. Ping me when something good is
> ready for me to call."

## What Jonathan actually wants

A system that **runs in the background for six weeks** and shows him only the candidates worth his time. Specifically:

- Continuous LinkedIn sourcing, daily.
- Per-candidate qualification against the role-specific JD.
- Outreach to the qualified candidates, gauge response.
- Filter to ≥75% match AND successful initial response.
- Notify him, via his actual notification surface (browser push, email, whatever), when a candidate clears that bar.
- Survive his closing the laptop, his weekend, his trip to the offsite in week 3.
- Let him adjust criteria mid-run: "be stricter on Go for Backend" should reach the workers on the next cycle without
  his resubmitting the whole setup.

## Why this is `team`

Three properties, but in a different combination from task:

1. **Operator session lifetime < work duration.** Jonathan will close his laptop ~30 times over six weeks. He'll be on
   vacation for one of those weeks. The chat session will be torn down and rebuilt many times. The work must survive
   every one of those events.

2. **Push is structural, not optional.** Without push, Jonathan has no way to "wait" on a six-week process. The system
   runs invisibly; if it never pings him, he has no idea it found a candidate. The push channel isn't a feature add-on —
   it's what makes the long duration **meaningful** to a human operator.

3. **Mid-flight steering matters.** After week 2, he sees three Backend candidates surface but they're all Python-heavy
   when he wanted Go-first. He types: "Be stricter on Go." team supports this via `team_message` to the workers; new
   candidates evaluated after that message use the tightened criteria.

## What would fail if you used `task × N`

The failures here are not "inefficient." They are **structurally impossible**:

1. **AI SDK streams can't run for six weeks.** Practically capped at minutes to hours due to provider timeouts,
   connection lifetimes, server restarts. Even if you could, blocking the operator's chat session for six weeks is a
   category error — Jonathan needs that session for everything else he does.

2. **No mid-flight surfacing.** task either returns or doesn't. There's no "halfway through, I found a great candidate,
   here he is" message mechanism. You'd have to return early, but then the search stops — so Jonathan would have to
   manually re-fire task every time he wants more candidates. He's back to manual sourcing of sourcing requests.

3. **No mid-flight steering.** task's `prompt` is set at call time and doesn't change. Tightening criteria after week 2
   means killing the current task and starting a new one with the new prompt — losing whatever state the workers had
   built up.

## What this reveals about the design

**team is the primitive when the operator's session lifetime is bounded but the work isn't.** The decoupling between
session and work is team's structural contribution. Push delivery is what makes that decoupling **valuable** to a human
— without push, the work runs and finishes invisibly.

If push isn't wired (browser notification, email, Slack), team degrades to "task with worse UX." Push is not a feature;
it's load-bearing.

---

## Related reading

- Previous: [Multi-angle review](./multi-angle-review) — still on the task side
- Next: [Onboarding cohort](./onboarding-batch) — team plus cross-stage dependencies
- Coordination model: [Agent Team Architecture](../concepts/agent-team) — how long-lived members + mailbox make this
  work
