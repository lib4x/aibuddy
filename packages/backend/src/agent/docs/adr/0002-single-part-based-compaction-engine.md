# Converge on a single part-based compaction engine; remove the turn-unit engine

Aibuddy ran two Compaction engines behind a `CompactionEngineKind` switch: a turn-unit engine and a part-based engine. On
2026-07-11 we removed the turn-unit engine and made the part-based engine the only one — no switch, no
`DEFAULT_COMPACTION_ENGINE`, no `task.compaction_engine` column (server migration 0024).

The driver: Turn granularity was too coarse for long-horizon agents. The turn-unit engine could only compact at Turn
boundaries, never within an ongoing Turn, so a single long Turn could exceed Budget before ever reaching a boundary. The
part-based engine Reduces individual parts and Folds independently of Turn boundaries, which is the granularity a
long-running agent needs.

## Consequences

Removing the switch let us delete a large surface: two tables (`task_compaction`, `task_compaction_log`), two repository
interfaces, the `assign-engine` / `step-runner` / `reduce-budget` machinery, the summarize job, and `view_turn`. A
newcomer sees only one engine and no config knob — that spareness is deliberate, not an oversight.
