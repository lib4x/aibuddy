# Agent

The agent context covers how a persona is defined, run, and related to other personas — the vocabulary of Aibuddy's AI
execution engine. This is a glossary, not a spec; implementation rules live in `CLAUDE.md` and `.claude/rules/`.

**Inclusion test:** a term earns a place here only if the execution engine itself manipulates it. Concepts resolved
_before_ a Turn — billing tiers, tool allow-lists, loadout resolution — belong to the platform context and appear here
only as a pointer.

## Language

**Agent**: A persona that can be assigned work, carrying an identity, instructions, and a bounded set of tools. Its
definition lives either in the database or built into code. "Main" and "sub" describe how an Agent is invoked in a given
run — not two kinds of Agent. _Avoid_: bot, assistant, persona (as a standalone term)

### Execution

The three execution layers follow mainstream agent-architecture naming: **Session** (Anthropic), **Turn** (OpenAI +
Anthropic), **Step** (Vercel AI SDK, our runtime). `Session ⊃ Turn ⊃ Step`.

**Session**: The durable, resumable container an Agent works within — it holds full context across many interactions and
can be returned to or re-triggered. Realized as one of two forms: a Task or a Chat. _Avoid_: thread, conversation (as
the umbrella)

**Task**: A Session that represents a unit of assigned, goal-bearing work — it has a defined outcome and can complete.
One of the two forms a Session takes. _Avoid_: job, ticket

**Chat**: A Session that is an open-ended conversation with no fixed completion. The other form a Session takes.
_Avoid_: conversation (prefer Chat, matching `chat_conversation`), thread

**Turn**: One interaction cycle within a Session: from input to the Agent going idle. A Session has many Turns; each
carries a state (idle / working / failed / completed). _Avoid_: run (OpenAI's execution-flavored synonym for the same
unit), loop (the mechanism, not the instance)

**Step**: One model call plus the tool calls it triggers — a single iteration of the agent loop, nested inside a Turn.
_Avoid_: turn (that is the enclosing interaction cycle), iteration

**Delegation**: One Agent invoking another to do a scoped unit of work in private: the invoked Agent runs without
inheriting the caller's context and returns a single result. Vertical and invisible to the invoked Agent — the opposite
of a Mention. _Avoid_: task (the tool's name), subtask, spawn

### Compaction

**Compaction**: The process of keeping a Session's context within Budget by Reducing individual parts and, at the floor,
Folding older history into the Rolling summary. A precondition of a Turn, not an afterthought. _Avoid_: compression,
summarization (only one tactic within it), truncation

**Reduce**: The general act of replacing a part (usually a tool output) with a cheaper form. It has explicit kinds —
trim / llm / drop / skip — and the compaction layer never drops on its own initiative. _Avoid_: fold (that is the floor
act, not the general one), shrink, compress

**Fold**: The floor act: rolling older history into the Rolling summary. The only floor — not one of Reduce's kinds, a
distinct move. _Avoid_: reduce, collapse, merge

**Rolling summary**: The durable, sectioned Markdown "constitution" that Folded history lives in — the floor
representation kept when raw parts cannot be. Carried as context, never a stored transcript. _Avoid_: summary (bare),
digest, memo

**Snapshot**: The content-addressed record of how a part was reduced — the reduced form replayed each Turn, plus a
pointer to its Offloaded original. Also holds the Rolling summary and the cross-Turn anchor. _Avoid_: backup, cache

**Budget**: The token ceiling for a Session's live context that decides when Compaction must fire and how much it must
reclaim, measured against the real token count carried from the previous Turn. _Avoid_: limit, quota

**Raw window**: The most recent stretch of parts, kept verbatim and never touched by Compaction, so near-context stays
lossless. _Avoid_: recent window, live window

**Offload**: Moving a part's raw content out of live context into a sandbox file (under `compacted_outputs/`), leaving a
recovery pointer in its Snapshot — the recoverable form of dropping. _Avoid_: evict, archive, drop (a bare drop
discards; Offload preserves the raw)

### Delivery

**Deliverable**: The artifact an Agent produces as a Task's outcome and surfaces to the operator. Materialized and
addressable; the latest version supersedes earlier ones. _Avoid_: output, result, attachment, artifact (bare)

**Completion**: The terminal act by which an Agent declares a Task done and emits its Deliverables. A Task ends in
Completion; a Chat need not. _Avoid_: finish, done, complete (the tool's name)

### Memory

**Memory**: A durable fact an Agent persists to carry across Sessions and retrieves when relevant. Distinct from the
Rolling summary (compressed context within one Session) and a Snapshot (recoverable raw within one Session) — Memory
alone outlives the Session. _Avoid_: note, fact (bare), knowledge

**Recall**: The act of retrieving the Memories relevant to the current context. _Avoid_: fetch, lookup, load

### Capabilities

**Tool**: A named capability an Agent can invoke during a Turn (e.g. read a file, browse, complete). The unit of what an
Agent can do. _Avoid_: function, action, skill

**Capability**: A sandbox-provided enabler that a Tool depends on to exist at execution time (e.g. a memory or shell
sandbox). Lower-level than a Tool — it is the precondition, not the action. _Avoid_: feature, permission

**Tier** (→ platform): The gate that bounds which Tools and models an Agent is allowed. Resolved before a Run and never
seen by the execution engine — its canonical definition lives in the platform context; listed here only because it
determines an Agent's ceiling.

### Teamwork

**Channel**: A persistent shared space that a group of Agents are bound to, in which they see one another and exchange
visible messages. The anchor object of teamwork. _Avoid_: room, thread, conversation (as the team space)

**Team**: The set of Agents currently bound to a Channel. Flat — members are peers; no member owns another. _Avoid_:
crew, group, squad

**Lead**: A Team member assigned the coordinating role: orchestrating waves, closing out delivery, and routing
human-in-the-loop. A peer with a role, not a superior — it does not delegate work to members. _Avoid_: manager, owner,
orchestrator (as the persona), supervisor

**Mention (@)**: Addressing a specific Team member by name inside a Channel so it picks up work there. A peer hand-off
in shared, visible context — distinct from a private delegation. _Avoid_: assign, delegate, call
