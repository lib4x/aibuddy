ALTER TABLE "team_task"
  ADD COLUMN "revision" integer DEFAULT 1 NOT NULL,
  ADD COLUMN "revision_instruction" text;

CREATE TABLE "team_task_delivery" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "task_id" uuid NOT NULL REFERENCES "team_task"("id") ON DELETE CASCADE,
  "revision" integer NOT NULL,
  "instruction" text,
  "result" jsonb NOT NULL,
  "completed_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX "team_task_delivery_task_revision_unique_idx"
  ON "team_task_delivery" USING btree ("task_id", "revision");
CREATE INDEX "team_task_delivery_task_completed_idx"
  ON "team_task_delivery" USING btree ("task_id", "completed_at");

-- Preserve existing completed deliveries as revision 1 history.
INSERT INTO "team_task_delivery" ("task_id", "revision", "result", "completed_at")
SELECT "id", 1, "result", COALESCE("completed_at", now())
FROM "team_task"
WHERE "status" = 'completed' AND "result" IS NOT NULL
ON CONFLICT ("task_id", "revision") DO NOTHING;
