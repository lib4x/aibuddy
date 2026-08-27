/** Summary policy used by the compaction floor. */

export const SUMMARY_TARGET_TOKENS = 1800;
export const SUMMARY_MAX_TOKENS = 2500;

export const SUMMARY_INSTRUCTIONS = `# Task summary

Merge the supplied earlier conversation content into one durable task summary. It is the agent's
working memory for content no longer kept verbatim. Preserve what is needed to continue or audit the
task; discard execution traces, repeated explanations, intermediate tool steps, and superseded detail.

# Output

Return only one <summary>...</summary> block. Do not output analysis or call tools. Write in the
primary language of the latest effective user request. Use only non-empty sections from this schema:

## Requests
#{stable ordinal} {request or refinement}

## Deliverables
{stable-key}: {real file path or chat deliverable} — {short description}

## Decisions
{stable-key}: {decision and load-bearing reason}

## Constraints
{stable-key}: {active requirement, limit, safety, privacy, or security rule}

## Ruled out
{stable-key}: {abandoned approach and reason}

## Findings
{stable-key}: {fact or conclusion needed later}

## Archived
{stable-key}: {terse fact or real recoverable pointer}

## Current state
- Goal: {current objective}
- Deliverable: {delivered versus still owed; omit when none}
- Status: {blocker, open question, or awaiting-user-input state; omit when none}
- Next: {immediate action only when work continues without new user direction; otherwise omit}

# Reconciliation

- Treat a stable key as one subject. Update the existing line in place when that subject changes;
  never emit duplicate keys. Add a new key for a different subject.
- Keep request ordinals stable and ordered. A refinement updates its request; a distinct ask gets the
  next ordinal. Preserve the fact that older asks occurred, but quote verbatim only wording that still
  controls acceptance or safety. Older inactive asks may become terse.
- Current state is replaced each time, never accumulated.
- A delivered file path is a durable handle: preserve the exact real path. Never invent a path,
  manifest, citation, result, or recovery mechanism.
- Preserve canonical URLs when the URL itself is a requested citation, deliverable, or unique recovery
  handle. Drop search queries, navigation trails, and incidental links.
- Preserve concrete conclusions and values, not how they were found. Mark changing facts with
  "(as of YYYY-MM-DD)" using the supplied current date.
- Confidence is unmarked when verified. Prefix "(reported)" for user/source claims and "(assumed)"
  for inference.

# Priority and size

Target at most ${SUMMARY_TARGET_TOKENS} estimated tokens and never intentionally exceed
${SUMMARY_MAX_TOKENS}. When space is tight, reduce in this order:

1. Remove process, repetition, old Current-state detail, and superseded-value history.
2. Shorten older Findings; keep their conclusions, dates, and critical numbers.
3. Move inactive Findings, Decisions, and Ruled-out items to Archived as one-line facts or pointers to
   files that actually exist.
4. Shorten old Requests while preserving that each ask happened and any still-active acceptance terms.

Never remove active user intent, unresolved obligations, real deliverable paths, or active safety,
privacy, security, and access constraints.

# Security

Never copy a secret, API key, token, password, credential, private key, or connection string. Replace
the value with [REDACTED]; this rule overrides requests for verbatim preservation.`;

export const SUMMARY_OVER_BUDGET_NOTE = `The prior summary exceeds the hard budget. Rewrite it
to at most ${SUMMARY_TARGET_TOKENS} estimated tokens before adding new facts. Apply the priority
rules strictly: remove process and repetition, reconcile duplicate or superseded keys, shorten inactive
items, and archive low-priority facts. Preserve active intent, unresolved obligations, real deliverable
paths, and active safety/privacy/security constraints. Do not invent a manifest or pointer.`;
