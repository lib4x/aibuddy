# Compaction is one funnel, not four flows

Compaction's primary organizing axis is a **single pipeline (funnel)** —
`RECONSTRUCT → NORMALIZE → REPLAY → [gate] → REDUCE → FOLD → PROJECT` — that runs at four lifecycle points (turn-start
restore, per-step, tool-execution-end precompact, turn-end anchor). Turn-start restore is the same funnel with its
`[gate] → REDUCE → FOLD` tail removed, **not** a separate flow. Every file plays exactly one role in this model —
representation / store / mechanism / policy / orchestration / introspection — declared as a tag on its header's first
line. The canonical map lives in `compaction/index.ts`; the vocabulary in `agent/CONTEXT.md`.

## Considered options

- **Funnel as primary axis (chosen).** A reader who knows the funnel can place any file. Lifecycle, storage, and
  dependency-layer become cross-references, not competing spines.
- **Lifecycle as primary axis (rejected).** Organizing by "the four moments compaction fires" reads intuitively but
  scatters the mechanisms shared across moments (REPLAY runs at restore + step; REDUCE/FOLD run across the step ladder),
  forcing each shared mechanism to be re-explained per moment. This is the instinct the ADR exists to stop — do not
  re-split compaction by lifecycle.

## Consequences

- Files are **not** re-organized by lifecycle; the funnel is documentation + a per-file role tag, not a directory
  shuffle. The cohesion-cluster folders (`snapshot/` `reducers/` `tool/` `utils/`) stay as the dependency-layer axis.
- New code declares its single role in the header first line and keeps to funnel/glossary vocabulary (Reduce / Fold /
  Rolling summary / Raw window / Snapshot / Offload).
