-- Drop the per-task approval-mode binding (`ask` / `auto` / `full`).
-- The mode's only lever was which "ask the human" tools (confirm /
-- ask_user_question) were stripped from the loadout — the codebase has no
-- runtime risk gate. HITL now always keeps those tools available; the agent
-- triggers them at key nodes itself. See 0013_task_approval_mode.sql (added).

ALTER TABLE "task" DROP COLUMN IF EXISTS "approval_mode";
