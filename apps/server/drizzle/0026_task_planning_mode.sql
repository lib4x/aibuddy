-- Bind each task to one planning mode (`classic` / `metronome`). Captured at
-- create time and immutable after — drives which planning tool is injected at
-- run time (classic write_todos vs metronome plan/advance) AND the locked
-- composer selector.
-- Nullable: tasks created before this column stay null and fall back to `classic`.

ALTER TABLE "task" ADD COLUMN "planning_mode" varchar(16);
