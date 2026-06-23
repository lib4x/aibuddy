---
title: Agent Team Adaptation
description: How the Agent Team theoretical model lands in the Zapvol SaaS system — current state, gaps, adaptation decisions, and rollout path
lang: en
order: 16.5
---

## Where this doc sits

[Agent Team Architecture](../concepts/agent-team) describes the **pure theoretical model** of Agent Team — independent of any specific storage, process, or network choice.

This doc answers two questions:

1. **Current-state gap** — what concrete gaps separate our current implementation (see [Agent Teams (current implementation)](./agent-team)) from the theoretical model?
2. **Adaptation decisions** — when landing the theory onto this specific system of ours (SaaS web multi-tenant, PG + Redis + WebSocket), what choices were made, and why this way?

Please read [Agent Team Architecture](../concepts/agent-team) before this doc, otherwise the "gaps" and "adaptation" below have nothing to reference.

---

## Current state in one sentence

The current implementation is a **stream-lifecycle-based coordination model**:

- `team_create` spawns all members in one shot, each member is an AI SDK stream
- A member exits when its stream finishes, entering the terminal state `done` or `failed`, and **cannot be woken afterward**
- The Lead uses `team_status` long-poll (EventEmitter pubsub + heartbeat) to block the current turn until the team state changes
- `team_task` is a single discriminated-union tool, merging the three actions `create / claim / complete`
- Member communication goes through `team_message`, delivered to a DB-row-stored inbox, consumed once per step by the member in `prepareStep`

Full details in [Agent Teams (current implementation)](./agent-team) (261 lines, describing the current 3-service, 5-tool architecture).

---

## Gaps: theoretical model vs current implementation

Compared item by item against the theory's four primitives.

### Team

| Dimension       | Theory                                | Current state                       | Gap                              |
| --------------- | ------------------------------------- | ----------------------------------- | -------------------------------- |
| Create semantics | Empty team (just the Lead itself)    | Create + batch spawn N members      | Split spawn out of team_create   |
| Add member      | `team_member_add`, one at a time, any moment | Must list all at once in `team_create` | Missing the ability to add a member midway |
| Dissolve semantics | Emergency brake, not needed on the happy path | Same as left                  | Consistent, semantics need to be spelled out in the prompt |

### Member

| Dimension      | Theory                                                | Current state                                              | Gap                                          |
| -------------- | ----------------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------- |
| Lifecycle      | spawning → working ⇄ idle → shutdown                  | spawning → idle / working → done / failed                  | **Core gap: no idle state that can be woken** |
| Stream model   | Each turn is a new stream, rebuilt from persistence   | One long stream runs to natural completion                 | The wake / cold-restart path is not built at all |
| Lead specialization | The Lead is just a member with `role: "lead"`, with its own mailbox | The Lead has no mailbox, sees state directly via `team_status` long-poll | The Lead needs to move from long-poll to mailbox-driven |
| Completion contract | Turn ends naturally, member goes idle             | Must `complete_team_task` or the task auto-fails           | The contract disappears, but task_complete still exists (semantics softened) |

### Mailbox

| Dimension            | Theory                                              | Current state                              | Gap                                               |
| -------------------- | --------------------------------------------------- | ------------------------------------------ | ------------------------------------------------- |
| Existence            | Per-member persistent queue + kind classification   | `team_messages` DB table + `prepareStep` pull | Storage is there, but wake semantics, kind classification, and consume-equals-inject are all missing |
| Wake-triggering kind | `user_message` / `text` / `framework_alert`         | No kind distinction, all go into inbox uniformly | Need to add a kind field + wake decision logic   |
| Consumption method   | Consumed once when the turn starts, injected as a user-role message | `prepareStep` reminder injection every step | Consumption timing and injection position differ |
| Lead reception       | The Lead has a mailbox                               | The Lead has no mailbox                    | New                                               |

### Task

| Dimension      | Theory                                                          | Current state                            | Gap                              |
| -------------- | --------------------------------------------------------------- | ---------------------------------------- | -------------------------------- |
| Tool group     | Independent `task_create / task_update / task_complete`         | `team_task` discriminated union, bound to team | Split                       |
| Claim action   | Expressed via `task_update owner`                               | Independent `action=claim`               | Delete the claim concept         |
| Cross-team use | The task list can be independent of the team                    | Must have a team to use it               | Decouple                         |
| Dependency graph | Auto-advances                                                 | Same as left (`refreshTaskStatuses`)     | Consistent                       |
| Auto-notification | `task_complete` automatically writes a task_notification into the owner / Lead mailbox | No proactive notification, Lead sees via long-poll | New framework auto mailbox write |

### Lead-wake path

In theory the Lead wakes through its own mailbox; currently there is **no "Lead auto-wake" mechanism at all** — the Lead must use `team_status` long-poll within its own turn to wait for events.

This is the largest gap, and also the highest-priority item to land.

---

## Concrete adaptation decisions for our system

The theory says "members are long-lived and addressable," it doesn't say how to implement it. This section lists the concrete choices we made in our own SaaS environment, and why.

### Decision 1: Idle members implemented via "cold-restart rebuild," not by hanging long processes

**Theory options:** an idle member can be (a) an OS process hanging around, or (b) stream-exit + state-on-disk, rebuilt from transcript on wake.

**We choose (b).**

**Why:** SaaS multi-tenant. One user with 5 teams × 5 members × waiting several days = 25 long idle processes. Across users, thousands. Node processes can't afford to hang.

**Implementation intent:** the stream truly exits → member state written to PG (`status: "idle"`) → transcript written to PG → on wake the framework fetches the transcript + mailbox content, `agent.stream({ messages: [...transcript, <team-mailbox/>, ...] })` restarts.

**Cost:** prompt cache miss. Every wake re-sends the entire transcript. Anthropic's prompt caching API (5min TTL) can only cover short consecutive wakes. The first wake after a long idle (hours / days) is necessarily a full re-bill.

**This cost is deliberately accepted** — it trades LLM billing for Node process cost control. At a certain scale it may be worth building a "warm pool" (pre-warming common teams' transcripts into memory), but that is a v2 optimization, not v1.

### Decision 2: Mailbox stored as PG rows, wake signal via EventEmitter

**Theory options:** the mailbox is a persistent queue + a wake trigger mechanism, which concretely could be PG / Redis / SQS / filesystem / etc.

**We choose PG row + EventEmitter.**

**Why:**

- PG row: same source as the existing `team_messages` table, transactional guarantees + audit replay + crash tolerance
- EventEmitter: `team-event-bus.ts` is already doing this (broadcasting the coordinator's internal state changes); the wake signal reuses the same setup
- Redis in the system only handles cross-process ws broadcast, and we don't intend to extend it into a message broker (avoid a dual data source)

**Crash tolerance:** on process restart, scan PG once, find members with `status = "idle"` and unread mailbox messages, and re-wake them. This presses the risk of "losing a wake signal" down to zero.

**Upgrade path:** if we later find wake throughput hitting the EventEmitter ceiling, switch to BullMQ. **No impact on model semantics** — the mailbox is still PG, only the wake transport changes.

### Decision 3: Wake starts with same-process fire-and-forget, worker pool is a later path

**Theory options:** after a wake triggers, starting a new turn can be (a) same-process `void launchNextTurn()`, or (b) pushed to a separate worker pool to consume.

**We choose (a).**

**Why:**

- The existing `team-execution.ts` is already this shape (`void runMemberStream()`), reuse at 0 cost
- Under single-instance deployment there's no point introducing worker-queue complexity
- The tool surface / model concept **does not change at all** — switching to (b) is a pure implementation replacement

**When to switch to (b):**

- Multi-instance deployment + the need for smooth rate limiting
- When a single-process Node event loop is dragged down by LLM streams to a visible response latency

Not a current priority.

### Decision 4: `team_status` drops long-poll, becomes snapshot-only

**Theory:** under the mailbox model the Lead does not need to block and wait.

**Implementation:** delete the `waitForChange` / `waitForChangeMs` parameters, delete the Lead-side subscribe on the EventEmitter, delete the SSE heartbeat logic. The whole block goes offline.

**Rollback cost:** high — once long-poll is cut, the UI real-time-ness that earlier relied on it needs to move to the ws-hub broadcast path. This is chained work, but it aligns with the architectural direction.

### Decision 5: The Task tool group gets split out in this same overhaul

**Theory:** task is orthogonal to team; task_create / task_update / task_complete are independent tools.

**Implementation:** the entire `team_task` discriminated union is deleted, split into three independent tools. `task_complete` has side effects (automatically writes a mailbox notification + triggers dependency-graph advancement), and an independent tool makes the prompt description clearer.

**Why do it together this time:** the mailbox's `task_notification` kind is triggered by the `task_complete` side effect, so the two are already strongly semantically coupled; doing the split separately would instead require writing an intermediate adapter layer. It is a breaking change, and since we have to change it anyway, do it in passing.

### Decision 6: Coordinator mode gate deferred

**Theory:** part of the non-goals, not written into v1.

**Our current state:** the team tool group is attached to all tiers with team permission, and operators can use it as soon as they see it.

**Why not do the gate immediately:**

- The operator persona is a "busy B2B operator," and an extra "switch to coordination mode" step is friction
- The current user scale will not produce a noticeable cognitive load from team tools being mixed into ordinary chat tools
- The gate is a prompt-engineering problem, not an architectural one — it can be done later

**When to do it:** when the total tool count balloons to the point where ordinary users feel the prompt noise clearly.

### Decision 7: The push channel becomes its own workstream

**Theory:** non-goal.

**Our current state:** `wsHub.sendToUser` already exists — it can push to all of that user's active tabs. But **after the operator closes the browser**, the push can't get through.

**Adaptation path:**

- v1: use the existing `wsHub.sendToUser`, which works as long as the operator has at least one tab open. When the Lead writes a conversation message in a mailbox-driven turn, it **simultaneously** calls sendToUser to notify.
- v2: connect the browser Push API (can receive after closing the tab) / email (when fully offline). This is independent infrastructure, decoupled from the team model.

**Why v2 does not block v1:** the core value of Scenario 3 (six-week sourcing) is that the Sourcer's work is uninterrupted + the operator can see the full progress **after coming back**. That holds in v1. v2 is about compressing "perception latency" to seconds rather than minutes — an optimization, not a blocker.

### Decision 8: The SLA trigger is new infrastructure

**Theory:** non-goal.

**Implementation path:** a background periodic job (BullMQ repeatable / cron) scans the `tasks` table for rows that are `in_progress AND updated_at < now() - sla_threshold`, writes the corresponding records as `framework_alert` into Lead.mailbox, and triggers a wake.

**Why it is new infrastructure:** we have no cron-style background job framework today. BullMQ is already in the system (see `apps/server/src/lib/`), and a repeatable job can be used directly, but **SLA rule configuration / SLA threshold dynamization / multi-team shared cron** need separate thought.

This item **does not block Scenario 3** — Scenario 3 has no SLA concept, only push. But it **does block Scenario 4** — the onboarding batch's "remind if not signed within 72 hours" is its core value.

---

## Rollout path

Ordered by the minimal set that makes "Scenarios 3 and 4 end-to-end usable once done":

### Phase 1 — Change member to idle-not-done

The biggest conceptual change. Involves:

- Extend the member status state machine with `idle` / `shutdown`, delete `done`
- `runMemberStream` does not exit the reconciler on natural completion, but enters idle and writes to disk
- An idle member can still receive follow-up: a follow-up is a `send_message` to an existing member, not a `team_member_add` (that spawns a new member — see Phase 5)

Concrete files to change:

- `packages/backend/src/services/team-coordinator.ts` — status state machine
- `packages/backend/src/services/team-execution.ts` — stream end does not reconcile immediately, change to "enter idle after completing the task"
- `packages/backend/src/agent/prompts/team-member-prompt.ts` — delete the "must complete or fail" contract wording
- `packages/common/src/types/team.ts` — status enum

### Phase 2 — Mailbox + wake path

Add a mailbox table (or extend `team_messages`), add a `kind` field, implement wake decision, consume + inject when the turn starts.

- Extend the `team_messages` schema: add `kind`, `consumed_at`
- Add a mailbox write entry (`coordinator.writeToMailbox(...)`) to centrally handle the wake decision
- `team-execution.ts`: when the turn starts, call `consumeUnread(memberId)`, wrap the content into a `<team-mailbox/>` and inject it into the first user message
- `team-execution.ts`: when the turn ends naturally, re-check unread, and if any exists immediately continueTurn

### Phase 3 — The Lead has a mailbox + cut long-poll

- The Lead is also spawned as a member row (`role: "lead"`) at `team_create`, with a mailbox
- Delete the long-poll branch of `team_status`
- Delete the Lead-side subscribe in `team-event-bus.ts`
- User conversation messages enter the Lead mailbox as the `user_message` kind
- When a user message arrives, if the Lead is working, trigger abort + restart

This step needs to be coordinated with how the chat system integrates — "the Lead is a member, with a mailbox" needs to be aligned with where the chat session writes its messages. This step **touches ws-service / chat-execution-service**, a cross-service change.

### Phase 4 — Split out task\_\*

- Add the `task_create` / `task_update` / `task_complete` tools
- Keep the old `team_task` tool for a compatibility window, mark it deprecated in the prompt
- `task_complete` adds the framework side effect: write a task_notification into the owner / Lead mailbox

### Phase 5 — Add `team_member_add` / `team_member_shutdown`

- `team_create` narrows to "only create an empty team"
- Add `team_member_add` for single spawn
- Add `team_member_shutdown` via the cooperative protocol (write a `shutdown_request` kind message, the member decides approve/reject)

### Phase 6 — SLA / push v2 (independent workstream)

Does not block Phases 1-5. Schedule it according to Scenario 4's priority.

---

## Compatibility strategy across rollout phases

Every Phase is a breaking change, but **the external API does not change** (the conversation behavior the user perceives does not change), so it can be incremental:

- Phases 1-2 are internal refactors, behavior is basically consistent from the user's perspective (but with enhanced capability: members can be followed up)
- Phase 3 is the core overhaul, the Lead behavior changes the most — needs a round of end-to-end regression
- Phase 4 is a tool surface change, prompt engineering + a period of dual-tool coexistence
- Phase 5 is a further tool surface change, similar to 4

**There is no "all-or-nothing switch"** — completing each Phase gives the system a net capability gain without introducing regression.

---

## The relationship with the existing Agent Teams implementation doc

[Agent Teams (current implementation)](./agent-team) describes **the current implementation** (spawn-everything-upfront + stream-to-done + long-poll).

**Don't touch it for now** — it is a snapshot before Phase 1 begins, with audit / learning value.

After each Phase completes, add a "Phase N changelog" section to that doc, marking which original passages have become invalid and which doc to see for the new mechanism. **After Phase 5 completes**, rewrite the entire [Agent Teams (current implementation)](./agent-team) into an implementation description of the new shape, and archive the old doc to `agent/_history/agent-team-v1.md`.

---

## Current phase

(The corresponding code state may lag behind this section's description; defer to the git log.)

We are at **Phase 0**: the theoretical model has just been finalized ([Agent Team Architecture](../concepts/agent-team)), Phase 1 implementation has not started.

The next step is to assess the implementation complexity of Phase 1, and after confirming resources, begin changing the status state machine in `team-coordinator.ts`.
