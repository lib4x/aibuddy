-- Persist the loadout behind the budget's two overhead numbers: the assembled
-- system prompt (`instructions`) and the model-facing tool names (`tools`).
-- Written at the same node as the token counts (agentLoop's saveBudgetSnapshot),
-- so content and its measured cost live on one row. Nullable: rows written before
-- this migration (and any in-flight task whose budget inputs didn't change) stay
-- null and read as legacy in the admin detail page.

ALTER TABLE "task_budget" ADD COLUMN "instructions" text;
--> statement-breakpoint
ALTER TABLE "task_budget" ADD COLUMN "tools" jsonb;
