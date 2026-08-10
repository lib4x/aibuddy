-- Concept rename: the per-turn compaction engine "isolated" → "segmented".
-- The value is bound at task creation and drives the read/write path selection
-- (createCompactionEngine checks === 'segmented'). Any task row still holding the
-- legacy 'isolated' value must be carried over, otherwise it would silently fall
-- back to the rolling read path and mis-read its per-turn summary rows. Idempotent;
-- default rollout is 0% so this typically matches zero rows (defensive).
UPDATE "task" SET "compaction_engine" = 'segmented' WHERE "compaction_engine" = 'isolated';
