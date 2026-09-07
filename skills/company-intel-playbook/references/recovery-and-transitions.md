# Recovery and stage transitions

Use this reference after reopening a conversation, after context compaction, when the user says “continue,” or when the
current intent or progress is unclear.

## Recover state before acting

Call `workbench_get_company` and use the current dossier fields and `sectionStatus` as the progress record:

- `confirmed`: the section contains persisted data. Preserve populated fields and inspect the dossier for remaining gaps
  before deciding that the section is complete.
- `public_exhausted`: public-web research has already been attempted. Continue with `references/careers-site.md` rather
  than repeating the same search.
- `pending` or absent: not yet attempted. Use `references/public-web.md` for identity and synthesis work.
- Fresh `known` data: skip it unless a new signal makes it stale.

Briefly tell the user what you will do and what you are skipping so the lack of repetition is visible.

## Choose the next stage

Select one primary unit that is still missing and can be completed from the cheapest reliable source. For unsupported
fields, follow `references/gap-fill.md`: keep them empty, route them to manual input, and do not claim that a
nonexistent “manual needed” status was persisted.

## Continue

At the end of the turn, call `suggest_actions` with two or three executable next steps, such as “Investigate the
official careers site,” “Add employee reputation manually,” “Re-synthesize the opportunity insight,” or “Enter salary
data manually.” Set `disabled` and `reason` for actions with unmet prerequisites. After calling `suggest_actions`, end
the turn and wait for the user to choose; do not advance automatically.
