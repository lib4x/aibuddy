-- V4 compaction — three new tables (data / extraction job / tool audit).
--
-- Additive only: V2 paths (`task_message.compaction`, etc.) are untouched.
-- V4 sits behind a feature flag; deletion of V2 columns is a later migration.
--
-- See `.claude/design/compaction-v4-decision-log.md` §4 + §13 M1.

-- ============================================================================
-- task_compaction —— append-only decision entries (data table)
-- ============================================================================
CREATE TABLE "task_compaction" (
  "entry_id" bigserial PRIMARY KEY NOT NULL,
  "task_id" uuid NOT NULL REFERENCES "task"("id") ON DELETE CASCADE,
  "entry_type" text NOT NULL,
  "content" jsonb NOT NULL,
  "confidence" text DEFAULT 'high' NOT NULL,
  "assistant_id" text NOT NULL,
  "added_at" timestamp DEFAULT now() NOT NULL,
  "superseded_by_entry_id" bigint,
  "superseded_at" timestamp,
  "superseded_reason" text,
  CONSTRAINT "task_compaction_entry_type_check" CHECK (
    "entry_type" IN ('fact','constraint','approach_success','approach_failure',
                     'state_change','goal_update','resource_touched')
  ),
  CONSTRAINT "task_compaction_confidence_check" CHECK (
    "confidence" IN ('high','low')
  ),
  CONSTRAINT "task_compaction_superseded_by_fk" FOREIGN KEY ("superseded_by_entry_id")
    REFERENCES "task_compaction"("entry_id")
);--> statement-breakpoint

COMMENT ON COLUMN "task_compaction"."assistant_id" IS
  'The assistant message id of the turn this entry was extracted from.';--> statement-breakpoint

-- Hot path: every prefix build hits this. Partial index keeps it lean.
CREATE INDEX "task_compaction_active_idx" ON "task_compaction"
  USING btree ("task_id","entry_id")
  WHERE "superseded_by_entry_id" IS NULL;--> statement-breakpoint

CREATE INDEX "task_compaction_by_type_idx" ON "task_compaction"
  USING btree ("task_id","entry_type","added_at");--> statement-breakpoint

-- ============================================================================
-- task_compaction_log —— extraction job state (process table)
-- ============================================================================
CREATE TABLE "task_compaction_log" (
  "task_id" uuid NOT NULL REFERENCES "task"("id") ON DELETE CASCADE,
  "assistant_id" text NOT NULL,
  "status" text NOT NULL,
  "fallback_tier" text,
  "enqueued_at" timestamp DEFAULT now() NOT NULL,
  "processing_at" timestamp,
  "completed_at" timestamp,
  "attempt_count" integer DEFAULT 0 NOT NULL,
  "error" text,
  "entries_added" integer,
  "entries_superseded" integer,
  CONSTRAINT "task_compaction_log_status_check" CHECK (
    "status" IN ('pending','processing','ready','failed')
  ),
  CONSTRAINT "task_compaction_log_fallback_tier_check" CHECK (
    "fallback_tier" IS NULL OR "fallback_tier" IN ('primary','fallback','heuristic')
  )
);--> statement-breakpoint

COMMENT ON COLUMN "task_compaction_log"."assistant_id" IS
  'The assistant message id of the turn this extraction job processes.';--> statement-breakpoint

-- Composite PK = idempotency lock — backs upsertJob's ON CONFLICT DO NOTHING.
CREATE UNIQUE INDEX "task_compaction_log_pk" ON "task_compaction_log"
  USING btree ("task_id","assistant_id");--> statement-breakpoint

-- Ops queries only — partial index avoids bloating the table.
CREATE INDEX "task_compaction_log_audit_idx" ON "task_compaction_log"
  USING btree ("status","processing_at")
  WHERE "status" IN ('processing','failed');--> statement-breakpoint

-- ============================================================================
-- task_tool_compaction —— step-level compaction audit trail
--
-- Selective recording: phase3_lazy_compact / phase5a_drop / phase5b_breach /
-- supersession only. UNIQUE(task_id, tool_call_id, phase) absorbs retries.
-- ============================================================================
CREATE TABLE "task_tool_compaction" (
  "event_id" bigserial PRIMARY KEY NOT NULL,
  "task_id" uuid NOT NULL REFERENCES "task"("id") ON DELETE CASCADE,
  "tool_call_id" text NOT NULL,
  "tool_name" text NOT NULL,
  "assistant_id" text,
  "phase" text NOT NULL,
  "fallback_tier" text,
  "raw_token_count" integer,
  "compacted_token_count" integer,
  "offload_ref" text,
  "occurred_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "task_tool_compaction_phase_check" CHECK (
    "phase" IN ('phase3_lazy_compact','phase5a_drop','phase5b_breach','supersession')
  ),
  CONSTRAINT "task_tool_compaction_fallback_tier_check" CHECK (
    "fallback_tier" IS NULL OR "fallback_tier" IN ('primary','fallback','heuristic')
  )
);--> statement-breakpoint

COMMENT ON COLUMN "task_tool_compaction"."assistant_id" IS
  'The assistant message id of the turn during which this compaction event occurred.';--> statement-breakpoint

CREATE UNIQUE INDEX "task_tool_compaction_dedupe_idx" ON "task_tool_compaction"
  USING btree ("task_id","tool_call_id","phase");--> statement-breakpoint

CREATE INDEX "task_tool_compaction_by_task_idx" ON "task_tool_compaction"
  USING btree ("task_id","occurred_at");--> statement-breakpoint

CREATE INDEX "task_tool_compaction_by_phase_idx" ON "task_tool_compaction"
  USING btree ("phase","occurred_at");--> statement-breakpoint
