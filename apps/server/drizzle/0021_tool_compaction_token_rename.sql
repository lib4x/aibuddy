-- task_tool_compaction: token columns lose the redundant `_count` suffix (they're numbers —
-- `raw_tokens` / `compacted_tokens` reads cleaner), and gain a `method` column recording which
-- compaction strategy the tool used (`trim` deterministic slice / `llm` model summary) — for
-- audit/traceability now that both engines read this store's precompacted forms.
--
-- IF EXISTS guards: older dev DBs bootstrapped via db:push may lack the table; safe to skip.

ALTER TABLE IF EXISTS "task_tool_compaction" RENAME COLUMN "raw_token_count" TO "raw_tokens";--> statement-breakpoint
ALTER TABLE IF EXISTS "task_tool_compaction" RENAME COLUMN "compacted_token_count" TO "compacted_tokens";--> statement-breakpoint
ALTER TABLE IF EXISTS "task_tool_compaction" ADD COLUMN "method" text;
