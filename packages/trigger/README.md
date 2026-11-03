# @aibuddy/trigger

Time and event triggers shared by backend hosts, with business decisions kept in core.

| Setting                          | Default                                    |
| -------------------------------- | ------------------------------------------ |
| Event delivery lease / heartbeat | 90 s / 30 s                                |
| Delivery attempts / retry delay  | 3 / 30 s                                   |
| Batch limit                      | 20                                         |
| Server poll / Nudge idle delay   | 5 s / 5 min                                |
| Proactive observation            | Off; 5 jobs/batch, 6000 output tokens/call |

```text
Business write + event matches --same transaction--> PostgreSQL outbox
                                                         |
                                                 claim + renew lease
                                                         |
                                               core proactive policy
                                                         |
                                               saved decision + action

Schedule configuration --> Scheduler port --> host timer --> core task action
```

Triggers determine when work becomes eligible. Core determines whether an observed situation needs action; the host
performs that action. This keeps model calls, task creation and database drivers out of this package.

For example, a message in a watched server conversation records a `chat.activity` match in the message transaction. New
activity replaces pending matches for that conversation. After five idle minutes, core's Nudge policy returns `ignore`
or `act`. The handler saves the decision before atomically publishing an idempotent message and audit row. If
publication fails, a retry reuses that decision. A newer message invalidates the older observation.

## What this package does not do

- No agent engine, model calls, HTTP/IPC routes or database drivers.
- No user-configurable subscription API or workflow language. Event subscriptions are code-defined in v1.
- Server event persistence is implemented in PostgreSQL; desktop event delivery is not wired in v1.
- Schedule configuration, repository contracts and cron calculations live here. Task-specific schedule firing stays in
  core.
- Event delivery completion means the handler finished its durable work. It does not mean an agent completed
  successfully.
- Nudge continuation intents commit with their reminder and audit row in `chat_wake_action`. Core's
  `createChatWakeActionService()` processes them through the host's `executeWake()` rather than the legacy `wake()`.
  Action ids are stable response-message ids; busy targets remain pending without a failure penalty.
- Action states are `pending`, `accepted`, `running`, `succeeded`, `failed`, `cancelled`. Accepted work has not started
  agent effects and can be reclaimed after lease expiry. Once running, an interrupted action is reconciled from its
  persisted response: completed/cancelled messages repair the action outcome, while an unknown outcome fails without
  automatic tool replay. Running failures also never automatically replay tool effects.
- The host rechecks owner access, agent binding and source-message existence before atomic start, and fences final
  message writes by the action lease. Ordinary chat, tool continuations and wake actions share the conversation lock.
  Stop cancels queued actions; Clear cancels all actions in that conversation. Legacy team-event `wake()` remains an
  in-memory best-effort path.
- Occurrence/audit retention is currently explicit: no automatic deletion or replay API.

## Proactive pipelines

Trigger owns delivery. Core composes typed pipelines; the server owns durable handoffs and transactions.

```text
Trigger → Context → [evaluation input]
                    → Assessment → [decision]
                                    → Dispatch → [intent]
                                                  → Execution → [message + outcome]
```

| Core location under `services/proactive/` | Responsibility                                                          |
| ----------------------------------------- | ----------------------------------------------------------------------- |
| `pipelines/pipeline.ts`                   | Immutable typed stages, continue/stop, cancellation and metadata events |
| `pipelines/context-pipeline.ts`           | Consistent evidence capture, input validation, durable publication      |
| `pipelines/assessment-pipeline.ts`        | Captured input → model → output and semantic validation                 |
| `pipelines/evaluation-pipeline.ts`        | Prompt version guard, assessment and lease-fenced result persistence    |
| `pipelines/authorization-pipeline.ts`     | Current mode, readiness, supported contract and execution switch        |
| `pipelines/action-pipeline.ts`            | Atomic reservation/consumption and post-commit notification             |
| `control/`, `scenarios/`, `execution/`    | Human controls, scenario rules and bounded action implementations       |

Stage inputs and outputs are explicit. There is no growing mutable business context. The runtime does not own retries,
serialize executable closures, or resume at an arbitrary stage name. Hosts resume from persisted inputs, results,
intents and versioned checkpoints. A transaction remains one stage: fresh reads, authorization and reservation/effect
commit together. No model call runs inside that transaction.

`PROACTIVE_OBSERVE_ENABLED=true` records proposals while native Nudge continues independently.
`PROACTIVE_EXECUTION_ENABLED=true` instead selects active Nudge for new events; it defaults to false and never promotes
old observe records. Only `chat.reminder.v1` can execute: its bounded completion is local reminder persistence. External
sends, task creation, chat wake and task input are unsupported. Failed active enqueue never falls back to native.

Active ownership excludes terminal history. Coverage has a separate key from dynamic context: agent replies and known
task completion do not erase historical coverage review, while new free-text human messages still require
reconciliation. Human stop/wait controls remain durable until the issuing member explicitly releases them. Evidence is
captured under one repeatable-read transaction and refreshed before execution. Apply migrations through
`0032_breezy_multiple_man.sql`; old coverage reviews require a new confirmation. Detailed policy, timing and API
contracts live in the linked background jobs documentation. Tests use PGlite and mocked model responses.

Pipeline observers and post-commit notifications accept sync or async callbacks; failures are isolated without delaying
business completion. Production tracing correlates pipeline/stage with occurrence, evaluation and action IDs, never
message bodies, model payloads or lease tokens. Started/completed stages use debug logging; stopped/failed stages and
business outcomes remain visible at normal operational levels.

Evaluation persistence acknowledges `saved` or `lease_lost`. Only graceful shutdown refunds the current evaluation
attempt; renewal and processing failures retain the attempt and use persisted backoff. Dispatch and execution have
separate typed outcomes and failure boundaries. Record-level action faults roll back effects to a savepoint before
persisting retry metadata, so other ready records can proceed. Retry timing and budgets are documented in background
jobs; serialization/deadlock conflicts roll back the enclosing transaction and retry on a later poll.

## Integration

1. Define a versioned `TriggerEvent` and `EventTrigger` subscription in `common`.
2. Use `buildEventOccurrences()` and persist its matches in the business transaction. The database must enforce
   uniqueness of `(triggerId, eventId)` and serialize debounce updates for a subject.
3. Implement `EventTriggerRepository` with atomic claims and fenced writes.
4. Inject a `TriggerDispatcher` into `createEventTriggerService()`. A handler must recheck business state, validate its
   checkpoint, persist decisions before effects, and make effects idempotent. The delivery signal cancels lost leases.

Existing core schedule exports remain compatibility re-exports. Dependencies point from core to trigger, never back.

## Verification

`pnpm --filter @aibuddy/trigger test` checks matching, retries, lease loss and shutdown. Server integration coverage
lives in `apps/server/src/__tests__/{event-trigger,chat-wake-action,proactive-observation}.test.ts` and runs against
PGlite, including the complete migration chain, transaction rollback, crash recovery and stale-writer fencing.
Assessment fixtures in `packages/core/src/services/proactive/assessment/assessment.test.ts` cover authority, holds,
routing, conflicts, expiry, malformed output and prompt-injection evidence. Model generation is mocked in these tests;
no live-model judgment accuracy or production load claim is implied.
