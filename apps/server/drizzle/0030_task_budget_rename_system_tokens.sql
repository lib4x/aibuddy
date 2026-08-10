-- Align the physical column with the field name: `task_budget.system_tokens` was
-- kept as the old name after the TS field was renamed `system` → `instructions`.
-- Now that the loadout surfaces this number by name (admin Loadout tab), drop the
-- drift. RENAME preserves all existing data — no backfill needed.

ALTER TABLE "task_budget" RENAME COLUMN "system_tokens" TO "instructions_tokens";
