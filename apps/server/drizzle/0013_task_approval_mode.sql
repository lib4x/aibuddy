-- Bind each task to one approval mode (`ask` / `auto` / `full`). Captured at
-- create time and immutable after — drives the run-time loadout filter (which
-- "ask the human" tools get injected) AND the locked composer selector.
-- Nullable: tasks created before this column stay null and fall back to `ask`.

ALTER TABLE "task" ADD COLUMN "approval_mode" varchar(16);
