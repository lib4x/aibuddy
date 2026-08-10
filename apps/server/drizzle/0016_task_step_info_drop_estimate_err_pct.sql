-- Drop the derived estimate_err_pct column. It was redundant storage —
-- err% = (predicted_input_tokens − input_tokens) / input_tokens, and BOTH inputs
-- are already persisted on this row. Store raw, derive on read: the admin step
-- table now computes the error % at display time from those two columns.
-- (compaction_saved_tokens stays stored: its inputs are transient prepareStep
-- message-size estimates that aren't reconstructable at read time.)

ALTER TABLE "task_step_info" DROP COLUMN "estimate_err_pct";
