-- task_step_info: store the RAW post-compaction size instead of the derived saved amount.
-- `compacted_tokens` = reduce landing (the estimated effective input); set only when a
-- reduce fired. The pre-compaction size reuses the already-stored predicted_input_tokens
-- (in v3 they're the same number; v1 converges later), so we add just this one column.
--
-- Follows the same "store raw, derive on read" move as 0016 (which dropped estimate_err_pct):
-- with compacted_tokens + predicted_input_tokens persisted, the admin step table derives
-- `saved` (= predicted − compacted) AND the compacted-input estimate error
-- (= (compacted − billed) / billed) at display time.
--
-- `compaction_saved_tokens` is kept (not dropped) so pre-migration rows still render `saved`.
-- New rows leave it null and populate compacted_tokens instead.

ALTER TABLE "task_step_info" ADD COLUMN "compacted_tokens" integer;
